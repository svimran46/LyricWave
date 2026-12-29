/**
 * LyricWave Application Controller
 * 
 * Master controller unifying 4 music input sources:
 * 1. Microphone Recognition (Default hero view)
 * 2. Manual Search (Instant lookup across iTunes & LRCLIB)
 * 3. Last.fm (Live scrobbles from Apple Music, YouTube Music, Tidal, etc.)
 * 4. Spotify Live Tracking (Private Beta)
 * 
 * All sources feed one shared UnifiedSyncEngine, driving the
 * OLED Lyrics Reel Visualizer and Synced Lyrics View.
 */

import { CONFIG } from './config.js';
import {
  initiateLogin,
  handleRedirectCallback,
  fetchUserProfile,
  getStoredUserProfile,
  isAuthenticated,
  logout
} from './auth.js';
import { SpotifySource } from './spotify-source.js';
import { MicSource } from './mic.js';
import { searchTracks, findAlbumArt, SearchSource } from './search.js';
import { LastFmSource } from './lastfm.js';
import { PhoneMediaSource } from './phone-source.js';
import { UnifiedSyncEngine } from './engine.js';
import { ReelVisualizer, WORD_STYLES } from './reel.js';
import { AudioReactive } from './audio-reactive.js';
import { translateLyrics, defaultTargetLang, TRANSLATE_LANGUAGES, TranslationQuotaError } from './translate.js';
import { translateMeaning, TRANSLATION_LANGUAGES, TranslationError, defaultTranslationLang, sameWords } from './translation.js';
import { MiniLyricsWindow } from './mini-window.js';
import { BeatVisuals } from './visuals.js';
import { kineticRoles } from './kinetic.js';
import { VISUALIZERS, DEFAULT_VISUALIZER, findVisualizer, VisualizerPlayer } from './visualizers.js';
import { buildSong } from './song-visuals.js';
import { setupAndroidApp, resolveTheme, toLrc } from './android-app.js';
import { LyricCardMaker } from './card.js';
import { LibraryCollector } from './library.js';
import { MusicBrainzClient } from './musicbrainz.js';
import { LibraryView, rowArtUrl } from './library-view.js';
import { OpenverseClient, playableOpenTrack } from './openverse.js';
import { fetchLyrics, setUserLyricsProvider } from './lyrics.js';
import { UserLyricsStore, UserLyricsDialog } from './user-lyrics.js';
import { PlayQueue, RESTART_THRESHOLD_SEC } from './queue.js';
import { PlaylistStore, PlaylistsView, PlaylistPicker } from './playlists.js';
import { LibraryBackup, BackupFileError, backupFileName, describeCounts, describeRestore, MAX_BACKUP_BYTES } from './backup.js';

// DOM Elements: Navigation Tabs
const sourceNav = document.getElementById('sourceNav');
const sourceTabs = document.querySelectorAll('.source-tab');
const tabPanels = {
  phone: document.getElementById('panelPhone'),
  mic: document.getElementById('panelMic'),
  search: document.getElementById('panelSearch'),
  charts: document.getElementById('panelCharts'),
  library: document.getElementById('panelLibrary'),
  connect: document.getElementById('panelConnect'),
  lastfm: document.getElementById('panelLastfm'),
  spotify: document.getElementById('panelSpotify')
};

// DOM Elements: Connect Segmented Switcher
const panelConnect = document.getElementById('panelConnect');
const btnSubLastfm = document.getElementById('btnSubLastfm');
const btnSubSpotify = document.getElementById('btnSubSpotify');
const subPanels = {
  lastfm: document.getElementById('panelLastfm'),
  spotify: document.getElementById('panelSpotify')
};

// DOM Elements: Recent Songs
const appContainer = document.querySelector('.container');
const recentSongsList = document.getElementById('recentSongsList');
const btnClearRecent = document.getElementById('btnClearRecent');

// DOM Elements: On-Stage Live Sync Nudge
const btnNudgeMinus = document.getElementById('btnNudgeMinus');
const btnNudgePlus = document.getElementById('btnNudgePlus');
const btnNudgeReset = document.getElementById('btnNudgeReset');
const onStageOffsetLabel = document.getElementById('onStageOffsetLabel');

// DOM Elements: Keyboard Shortcuts Cheat-sheet Modal
const btnOpenShortcuts = document.getElementById('btnOpenShortcuts');
const shortcutsBackdrop = document.getElementById('shortcutsBackdrop');
const btnCloseShortcuts = document.getElementById('btnCloseShortcuts');
const btnDoneShortcuts = document.getElementById('btnDoneShortcuts');

// DOM Elements: Mobile Bottom Sheet Drag Handle
const settingsDialog = document.getElementById('settingsDialog');

// DOM Elements: Toasts & Header
const toastRegion = document.getElementById('toastRegion');
const offlineBanner = document.getElementById('offlineBanner');
const offlineBannerText = document.getElementById('offlineBannerText');
const btnInstallPwa = document.getElementById('btnInstallPwa');
const btnOpenSettings = document.getElementById('btnOpenSettings');

// DOM Elements: Developer Mode
const devModeBanner = document.getElementById('devModeBanner');
const devClientIdStatus = document.getElementById('devClientIdStatus');
const devRedirectStatus = document.getElementById('devRedirectStatus');
const devDbgRawMs = document.getElementById('devDbgRawMs');
const devDbgEstimatedMs = document.getElementById('devDbgEstimatedMs');
const devDbgDriftMs = document.getElementById('devDbgDriftMs');
const devDbgLatencyMs = document.getElementById('devDbgLatencyMs');
const devDbgPollStatus = document.getElementById('devDbgPollStatus');
const devDbgPlayState = document.getElementById('devDbgPlayState');

// DOM Elements: Microphone Input
const btnMicListen = document.getElementById('btnMicListen');
const micRingPulse = document.getElementById('micRingPulse');
const micStatusTitle = document.getElementById('micStatusTitle');
const micStatusSubtitle = document.getElementById('micStatusSubtitle');
const micCountdownWrap = document.getElementById('micCountdownWrap');
const micCountdownText = document.getElementById('micCountdownText');
const micCountdownCircle = document.getElementById('micCountdownCircle');
const micLevelMeterWrap = document.getElementById('micLevelMeterWrap');
const micLevelFill = document.getElementById('micLevelFill');
const micActionRow = document.getElementById('micActionRow');
const btnMicCancel = document.getElementById('btnMicCancel');
const btnShowMicConsent = document.getElementById('btnShowMicConsent');
const micConsentBackdrop = document.getElementById('micConsentBackdrop');
const btnCloseMicConsent = document.getElementById('btnCloseMicConsent');
const btnCancelMicConsent = document.getElementById('btnCancelMicConsent');
const btnAcceptMicConsent = document.getElementById('btnAcceptMicConsent');

// DOM Elements: Search Input
const searchInput = document.getElementById('searchInput');
const btnClearSearch = document.getElementById('btnClearSearch');
const searchResults = document.getElementById('searchResults');

// DOM Elements: Charts Panel
const panelCharts = document.getElementById('panelCharts');
const chartsListContainer = document.getElementById('chartsListContainer');
const btnRefreshCharts = document.getElementById('btnRefreshCharts');
const chartCountrySelect = document.getElementById('chartCountry');
const chartsSubtitle = document.getElementById('chartsSubtitle');
const genrePills = document.querySelectorAll('.genre-pill');

// DOM Elements: Last.fm Input
const lastfmUserInput = document.getElementById('lastfmUserInput');
const btnConnectLastfm = document.getElementById('btnConnectLastfm');
const lastfmStatusInfo = document.getElementById('lastfmStatusInfo');
const lastfmStatusMsg = document.getElementById('lastfmStatusMsg');
const btnDisconnectLastfm = document.getElementById('btnDisconnectLastfm');

// DOM Elements: Spotify Beta
const spotifyLoggedOut = document.getElementById('spotifyLoggedOut');
const spotifyLoggedIn = document.getElementById('spotifyLoggedIn');
const btnLoginSpotify = document.getElementById('btnLoginSpotify');
const btnLogoutSpotify = document.getElementById('btnLogoutSpotify');
const userName = document.getElementById('userName');
const userAvatar = document.getElementById('userAvatar');
const avatarFallback = document.getElementById('avatarFallback');

// DOM Elements: Stage (Now Playing), Mini player & More sheet
const activePlaybackView = document.getElementById('activePlaybackView');
const btnStageCollapse = document.getElementById('btnStageCollapse');
const btnMoreSheet = document.getElementById('btnMoreSheet');
const miniPlayer = document.getElementById('miniPlayer');
const btnMiniOpen = document.getElementById('btnMiniOpen');
const btnMiniPlay = document.getElementById('btnMiniPlay');
const miniPlayUse = document.getElementById('miniPlayUse');
const miniTitle = document.getElementById('miniTitle');
const miniArtist = document.getElementById('miniArtist');
const miniArt = document.getElementById('miniArt');
const phoneNowCard = document.getElementById('phoneNowCard');
const phoneNowArt = document.getElementById('phoneNowArt');
const phoneNowArtPlaceholder = document.getElementById('phoneNowArtPlaceholder');
const phoneNowTitle = document.getElementById('phoneNowTitle');
const phoneNowArtist = document.getElementById('phoneNowArtist');
const btnPhoneNowOpen = document.getElementById('btnPhoneNowOpen');
const miniArtPlaceholder = document.getElementById('miniArtPlaceholder');
const miniProgressFill = document.getElementById('miniProgressFill');
const moreSheetBackdrop = document.getElementById('moreSheetBackdrop');
const moreSheet = document.getElementById('moreSheet');
const moreSheetHandle = document.getElementById('moreSheetHandle');
const btnCloseMoreSheet = document.getElementById('btnCloseMoreSheet');
const btnMoreOpenSettings = document.getElementById('btnMoreOpenSettings');
const animStyleButtons = document.querySelectorAll('.anim-style-btn');
const lyricFontButtons = document.querySelectorAll('.lyric-font-btn');
const lyricColorButtons = document.querySelectorAll('.lyric-color-btn');
const beatSyncStatus = document.getElementById('beatSyncStatus');
const beatSyncHint = document.getElementById('beatSyncHint');
const btnEnableAudioMode = document.getElementById('btnEnableAudioMode');
const btnReelExitFs = document.getElementById('btnReelExitFs');
const wordModeValue = document.getElementById('wordModeValue');
const trackArt = document.getElementById('trackArt');
const artPlaceholder = document.getElementById('artPlaceholder');
const playStateDot = document.getElementById('playStateDot');
const playStateText = document.getElementById('playStateText');
const trackSourceBadge = document.getElementById('trackSourceBadge');
const trackTitle = document.getElementById('trackTitle');
const trackArtist = document.getElementById('trackArtist');
const trackAlbum = document.getElementById('trackAlbum');
const trackLicense = document.getElementById('trackLicense');
const btnPlayPause = document.getElementById('btnPlayPause');
const iconPlay = document.getElementById('iconPlay');
const iconPause = document.getElementById('iconPause');
const btnSeekBack = document.getElementById('btnSeekBack');
const btnSeekForward = document.getElementById('btnSeekForward');
const btnResync = document.getElementById('btnResync');
const btnListenAgain = document.getElementById('btnListenAgain');
const btnShareSong = document.getElementById('btnShareSong');
const btnMakeLyricCard = document.getElementById('btnMakeLyricCard');
const btnEditUserLyrics = document.getElementById('btnEditUserLyrics');
const userLyricsBackdrop = document.getElementById('userLyricsBackdrop');
const lyricsCredit = document.getElementById('lyricsCredit');
const lyricsCreditText = document.getElementById('lyricsCreditText');
const btnLyricsCreditEdit = document.getElementById('btnLyricsCreditEdit');
const lyricCardBackdrop = document.getElementById('lyricCardBackdrop');
const firstRunHint = document.getElementById('firstRunHint');
const btnDismissFirstRun = document.getElementById('btnDismissFirstRun');
const progressTrack = document.getElementById('progressTrack');
const progressBarFill = document.getElementById('progressBarFill');
const timeElapsed = document.getElementById('timeElapsed');
const timeDuration = document.getElementById('timeDuration');

// DOM Elements: Reel Visualizer
const reelContainer = document.getElementById('reelContainer');
const reelCanvas = document.getElementById('reelCanvas');
const reelLineBox = document.getElementById('reelLineBox');
const reelLineText = document.getElementById('reelLineText');
const reelPrevLine = document.getElementById('reelPrevLine');
const reelNextLine = document.getElementById('reelNextLine');
const btnToggleWordMode = document.getElementById('btnToggleWordMode');
const btnFullscreen = document.getElementById('btnFullscreen');
const fsLabel = document.getElementById('fsLabel');
const themePills = document.querySelectorAll('.btn-theme-pill'); // legacy pills (themes now live in the More sheet / Settings swatches)
const stageArtBackdrop = document.getElementById('stageArtBackdrop');
const goldScene = document.getElementById('goldScene');

// DOM Elements: Synced Lyrics View
const lyricsStatusBadge = document.getElementById('lyricsStatusBadge');
const lyricsStatusText = document.getElementById('lyricsStatusText');
const lyricsContent = document.getElementById('lyricsContent');
const btnToggleAutoRelisten = document.getElementById('btnToggleAutoRelisten');
const autoRelistenDot = document.getElementById('autoRelistenDot');
const autoRelistenLabel = document.getElementById('autoRelistenLabel');
const tapLineBanner = document.getElementById('tapLineBanner');
const btnDismissTapBanner = document.getElementById('btnDismissTapBanner');

const tapLineText = document.getElementById('tapLineText');
const tapLineLink = document.getElementById('tapLineLink');
const btnToggleTranslation = document.getElementById('btnToggleTranslation');
const translationToggleText = document.getElementById('translationToggleText');
const settingTranslationLang = document.getElementById('settingTranslationLang');
const btnFavorite = document.getElementById('btnFavorite');
const btnDockShare = document.getElementById('btnDockShare');
const btnLoopPart = document.getElementById('btnLoopPart');
const loopBanner = document.getElementById('loopBanner');
const loopBannerText = document.getElementById('loopBannerText');
const btnMiniWindow = document.getElementById('btnMiniWindow');

// DOM Elements: Preferences Modal
const settingsBackdrop = document.getElementById('settingsBackdrop');
const btnCloseSettings = document.getElementById('btnCloseSettings');
const btnDoneSettings = document.getElementById('btnDoneSettings');
const themeCards = document.querySelectorAll('.theme-swatch-card');
const settingFontSize = document.getElementById('settingFontSize');
const lblFontSize = document.getElementById('lblFontSize');
const settingWordMode = document.getElementById('settingWordMode');
const settingHaptics = document.getElementById('settingHaptics');
const settingTranslate = document.getElementById('settingTranslate');
const settingTranslateLang = document.getElementById('settingTranslateLang');
const btnToggleRomanize = document.getElementById('btnToggleRomanize');
const romToggleText = document.getElementById('romToggleText');
const reelLineTranslation = document.getElementById('reelLineTranslation');
const settingRecognitionProvider = document.getElementById('settingRecognitionProvider');
const settingDebugMode = document.getElementById('settingDebugMode');
const diagnosticsDrawer = document.getElementById('diagnosticsDrawer');
const btnResetDefaults = document.getElementById('btnResetDefaults');
const dbgPositionMs = document.getElementById('dbgPositionMs');
const dbgEffectiveMs = document.getElementById('dbgEffectiveMs');
const dbgActiveLine = document.getElementById('dbgActiveLine');
const dbgSource = document.getElementById('dbgSource');

// Configuration & Storage Keys
const STORAGE_THEME_KEY = 'lyricwave_theme';
const STORAGE_WORD_MODE_KEY = 'lyricwave_word_mode';
const STORAGE_FONT_SCALE_KEY = 'lyricwave_font_scale';
const STORAGE_LAST_SOURCE_KEY = 'lyricwave_last_source';
const STORAGE_RECENT_SONGS_KEY = 'lyricwave_recent_songs';
const STORAGE_FIRST_RUN_DISMISSED_KEY = 'lyricwave_first_run_dismissed';
const STORAGE_TIP_KEY = 'lyricwave_play_tip_seen';
const STORAGE_SEARCH_RECENT_KEY = 'lyricwave_search_recent';
const STORAGE_COUNTRY_KEY = 'lyricwave_country';
const STORAGE_MEANING_KEY = 'lyricwave_translation';
const STORAGE_MEANING_LANG_KEY = 'lyricwave_translation_lang';
const STORAGE_ANIM_KEY = 'lyricwave_lyric_anim';
const STORAGE_LYRIC_FONT_KEY = 'lyricwave_lyric_font';
const STORAGE_LYRIC_COLOR_KEY = 'lyricwave_lyric_color';
const STORAGE_HAPTICS_KEY = 'lyricwave_haptics';
const MAX_RECENT_SONGS = 10;

/**
 * True when running inside the bundled Android app (WebView served from appassets).
 */
const IS_NATIVE_APP = typeof window !== 'undefined' && (
  window.location.hostname === 'appassets.androidplatform.net' ||
  /LyricWaveNativeApp/.test(navigator.userAgent || '')
);

/** Every theme the UI offers (order = swatch order). Light themes tell the system bars to use dark icons. */
const THEME_IDS = ['indigo', 'coral-prism', 'neon-contour', 'adaptive', 'aurora', 'vinyl', 'paper', 'neon', 'pixel', 'minimal', 'sunset', 'ocean', 'sakura', 'mono', 'synthwave', 'forest', 'system', 'material'];
const ANIM_STYLES = ['pulse', 'reveal', 'karaoke', 'kinetic', 'typewriter', 'blur', 'wave', 'neon', 'gold', 'flip', 'minimal'];
/** Styles that follow the beat (CSS --beat / --vocal / --energy); the rest ignore the audio analysis. */
const REACTIVE_STYLES = new Set(['pulse', 'karaoke', 'kinetic', 'neon']);
const DEFAULT_ANIM_STYLE = 'pulse';

function getDefaultTheme() {
  return IS_NATIVE_APP ? 'system' : 'indigo';
}

function safeGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

// Application State
let activeTab = localStorage.getItem(STORAGE_LAST_SOURCE_KEY) || 'mic';
let currentTheme = THEME_IDS.includes(localStorage.getItem(STORAGE_THEME_KEY)) ? localStorage.getItem(STORAGE_THEME_KEY) : getDefaultTheme();
let currentAnimStyle = ANIM_STYLES.includes(safeGet(STORAGE_ANIM_KEY)) ? safeGet(STORAGE_ANIM_KEY) : DEFAULT_ANIM_STYLE;
let hapticsEnabled = safeGet(STORAGE_HAPTICS_KEY) !== 'false';
let isWordMode = localStorage.getItem(STORAGE_WORD_MODE_KEY) !== 'false';
// Lyric letter conversion & romanization (see translate.js)
const STORAGE_TRANSLATE_KEY = 'lyricwave_translate';
const STORAGE_TRANSLATE_LANG_KEY = 'lyricwave_translate_lang';
let isTranslateOn = safeGet(STORAGE_TRANSLATE_KEY) !== 'false';
const storedLang = safeGet(STORAGE_TRANSLATE_LANG_KEY);
let translateLang = (storedLang && TRANSLATE_LANGUAGES.some(([code]) => code === storedLang)) ? storedLang : defaultTargetLang();
let currentTranslations = [];
// Translation of each line into the reader's language (translation.js); off until asked for
let isMeaningOn = safeGet(STORAGE_MEANING_KEY) === 'true';
const storedMeaningLang = safeGet(STORAGE_MEANING_LANG_KEY);
let meaningLang = TRANSLATION_LANGUAGES.some(([code]) => code === storedMeaningLang) ? storedMeaningLang : defaultTranslationLang();
let currentMeanings = [];
let loop = null; // repeating part: { start, end } line indexes; end is null while picking
let favoriteOn = false;
let shownIntro = '';
let meaningRequestId = 0;
let meaningAbort = null;
let currentReelLineIndex = -1;
let translateRequestId = 0;
let translateAbort = null;
let currentFontScale = parseInt(localStorage.getItem(STORAGE_FONT_SCALE_KEY) || '100', 10);
let deferredInstallPrompt = null;
let searchDebounceTimer = null;
let searchRequestSeq = 0;
let lineElements = [];
let reelWordElements = [];
let cursorIdleTimeout = null;

/**
 * Check if Developer Mode is active (strictly when explicitly requested via ?dev=1)
 */
function isDevMode() {
  const urlParams = new URLSearchParams(window.location.search);
  return urlParams.get('dev') === '1';
}

/** True inside the Electron desktop app (desktop/preload.cjs exposes this bridge). */
const IS_DESKTOP_APP = typeof window !== 'undefined' && Boolean(window.LyricWaveDesktop && window.LyricWaveDesktop.isDesktop);

/**
 * Keep-screen-on while lyrics play. The Screen Wake Lock API is unavailable in Android
 * WebView, so the native shell exposes a one-method bridge for it.
 */
function setNativeKeepScreenOn(on) {
  try {
    if (window.LyricWaveNative && typeof window.LyricWaveNative.setKeepScreenOn === 'function') {
      window.LyricWaveNative.setKeepScreenOn(Boolean(on));
    }
  } catch {}
}

// =====================================================================
// Icons (inline SVG sprite in index.html), haptics & system-bar colour
// =====================================================================

/** Markup for a sprite icon. `name` is always a trusted literal. */
function icon(name, size = '') {
  const px = size === 'sm' ? 18 : (size === 'lg' ? 28 : 24);
  return `<svg class="icon${size ? ` icon--${size}` : ''}" width="${px}" height="${px}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
}

/** Swap the glyph of an existing <use> element. */
function setUseIcon(useEl, name) {
  if (useEl) useEl.setAttribute('href', `#i-${name}`);
}

/** Native haptic tick (Android app only; the bridge does not exist on the web). kind: light | confirm | success | reject */
function haptic(kind = 'light') {
  if (!hapticsEnabled) return;
  try { window.LyricWaveNative?.haptic?.(kind); } catch {}
}

let chromeProbe = null;
/** Resolve the current --bg token to an opaque #rrggbb (computed colours come back as rgb()/rgba()). */
function readThemeBackground() {
  try {
    if (!chromeProbe) {
      chromeProbe = document.createElement('i');
      chromeProbe.setAttribute('aria-hidden', 'true');
      chromeProbe.style.cssText = 'display:none;background-color:var(--bg)';
      document.body.appendChild(chromeProbe);
    }
    const m = getComputedStyle(chromeProbe).backgroundColor.match(/\d+(\.\d+)?/g);
    if (m && m.length >= 3) {
      const [r, g, b] = m.slice(0, 3).map(Number);
      const alpha = m.length > 3 ? Number(m[3]) : 1;
      if (alpha > 0.5) return { hex: rgbToHex(r, g, b), r, g, b };
    }
  } catch {}
  return { hex: '#0a0c10', r: 10, g: 12, b: 16 };
}

/** Tell the OS (Android system bars, browser theme-color) about the background behind them. */
function syncChromeColor() {
  const { hex, r, g, b } = readThemeBackground();
  const isLight = getLuminance(r, g, b) > 0.4;
  try { window.LyricWaveNative?.setChromeColor?.(hex, isLight); } catch {}
  try { document.querySelector('meta[name="theme-color"]')?.setAttribute('content', hex); } catch {}
}

// =====================================================================
// Recently Identified Tracks (Persistent Local Storage)
// =====================================================================

function getRecentSongs() {
  try {
    const raw = localStorage.getItem(STORAGE_RECENT_SONGS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveRecentSong(track) {
  if (!track || !track.title) return;
  const recent = getRecentSongs();
  // Filter out duplicate if same title and artist
  const normalizedTitle = (track.title || '').trim().toLowerCase();
  const normalizedArtist = (track.artist || track.artists || '').trim().toLowerCase();
  const filtered = recent.filter(item => {
    const itemTitle = (item.title || '').trim().toLowerCase();
    const itemArtist = (item.artist || item.artists || '').trim().toLowerCase();
    return !(itemTitle === normalizedTitle && itemArtist === normalizedArtist);
  });

  const entry = {
    title: track.title,
    artist: track.artist || track.artists || 'Unknown Artist',
    album: track.album || '',
    albumArt: track.albumArt || '',
    durationSec: track.durationSec || (track.durationMs ? Math.round(track.durationMs / 1000) : 0),
    durationMs: track.durationMs || (track.durationSec ? track.durationSec * 1000 : 0),
    source: track.source || 'identified',
    timestamp: Date.now()
  };

  filtered.unshift(entry);
  if (filtered.length > MAX_RECENT_SONGS) {
    filtered.length = MAX_RECENT_SONGS;
  }

  try {
    localStorage.setItem(STORAGE_RECENT_SONGS_KEY, JSON.stringify(filtered));
  } catch (err) {
    console.warn('Failed to save recent song:', err);
  }

  renderRecentSongs();
}

function renderRecentSongs() {
  if (!recentSongsList) return;
  const songs = getRecentSongs();
  document.getElementById('sidebarRecentSection')?.classList.toggle('hidden', songs.length === 0);
  if (songs.length === 0) {
    recentSongsList.replaceChildren();
    return;
  }

  recentSongsList.innerHTML = '';
  const fragment = document.createDocumentFragment();

  songs.forEach((song) => {
    const btn = document.createElement('button');
    btn.className = 'recent-song-item';
    btn.type = 'button';
    btn.setAttribute('aria-label', `Show lyrics for ${song.title} by ${song.artist}`);

    const cleanArt = sanitizeUrl(song.albumArt);
    const artHtml = cleanArt
      ? `<img class="recent-song-art" src="${cleanArt}" alt="" width="32" height="32" loading="lazy" decoding="async">`
      : `<div class="recent-song-art recent-song-art--empty" aria-hidden="true">${icon('music', 'sm')}</div>`;

    btn.innerHTML = `
      ${artHtml}
      <div class="recent-song-text">
        <span class="recent-song-title">${escapeHtml(song.title)}</span>
        <span class="recent-song-artist">${escapeHtml(song.artist)}</span>
      </div>
    `;
    hideImageOnError(btn.querySelector('img.recent-song-art'));

    btn.addEventListener('click', () => {
      // Load track into searchSource & engine for interactive lyrics playback
      engine.connectSource(searchSource);
      searchSource.selectTrack({
        title: song.title,
        artist: song.artist,
        album: song.album,
        albumArt: song.albumArt,
        durationSec: song.durationSec,
        durationMs: song.durationMs
      }, true);
    });

    fragment.appendChild(btn);
  });

  recentSongsList.appendChild(fragment);
}

if (btnClearRecent) {
  btnClearRecent.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_RECENT_SONGS_KEY);
    renderRecentSongs();
    showAlert('Recent songs cleared.', 'info');
  });
}

// =====================================================================
// Screen Wake Lock API (Now Playing / Reel Mode)
// =====================================================================

let wakeLockSentinel = null;

async function requestWakeLock() {
  if (document.hidden || !engine.isPlaying) return;
  setNativeKeepScreenOn(true);
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
  // Only request if playing and document is visible
  if (wakeLockSentinel) return;
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
    });
  } catch (err) {
    // Fail silently (low battery mode, permissions, or backgrounded)
    wakeLockSentinel = null;
  }
}

async function releaseWakeLock() {
  setNativeKeepScreenOn(false);
  if (wakeLockSentinel) {
    try {
      await wakeLockSentinel.release();
    } catch {}
    wakeLockSentinel = null;
  }
}

// Re-request wake lock when returning to tab if playing
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseWakeLock();
  } else if (engine && engine.isPlaying) {
    requestWakeLock();
  }
});

// =====================================================================
// Media Session API (System & Lock Screen Controls)
// =====================================================================

function updateMediaSessionMetadata(track) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  if (!track || !track.title) {
    navigator.mediaSession.metadata = null;
    return;
  }

  try {
    const artwork = [];
    if (track.albumArt) {
      artwork.push(
        { src: track.albumArt, sizes: '96x96', type: 'image/jpeg' },
        { src: track.albumArt, sizes: '128x128', type: 'image/jpeg' },
        { src: track.albumArt, sizes: '256x256', type: 'image/jpeg' },
        { src: track.albumArt, sizes: '512x512', type: 'image/jpeg' }
      );
    }

    // Open tracks carry their license in the album line so the credit reaches the lock screen too.
    const openCredit = track.openTrack ? (track.openTrack.licenseLabel || track.openTrack.license) : '';
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist || track.artists || 'Unknown Artist',
      album: [track.album || '', openCredit].filter(Boolean).join(' · '),
      artwork
    });

    // Wire Play / Pause / Seek where source supports it
    setupMediaSessionActionHandlers();
  } catch (err) {
    // Fail silently on unsupported fields
  }
}

let mediaSessionHandlersAttached = false;
function setupMediaSessionActionHandlers() {
  if (mediaSessionHandlersAttached || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  mediaSessionHandlersAttached = true;

  try {
    navigator.mediaSession.setActionHandler('play', () => {
      engine.play();
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      engine.pause();
    });
    navigator.mediaSession.setActionHandler('seekbackward', (details) => {
      const skipSec = details.seekOffset || 5;
      engine.seekBy(-skipSec);
    });
    navigator.mediaSession.setActionHandler('seekforward', (details) => {
      const skipSec = details.seekOffset || 5;
      engine.seekBy(skipSec);
    });
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        engine.seek(details.seekTime);
      }
    });
  } catch {}
}

function updateMediaSessionPlaybackState(isPlaying) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
  } catch {}
}

const reel = new ReelVisualizer(reelCanvas, reelContainer, {
  theme: resolveTheme(currentTheme).base,
  wordByWordMode: isWordMode
});

// Beat / vocal sync: native audio analysis in the Android app, lyric-rhythm estimate everywhere else.
const audioReactive = new AudioReactive();
reel.setAnimationStyle(currentAnimStyle);
reel.setAudioReactive(audioReactive);
reelContainer.dataset.anim = currentAnimStyle;

// Fullscreen beat visuals (bloom / rings / particles + the laser border), active only while the reel is fullscreen.
const fsVisualsCanvas = document.getElementById('fsVisualsCanvas');
const beatVisuals = fsVisualsCanvas
  ? new BeatVisuals(fsVisualsCanvas, reelContainer, { minFrameIntervalMs: reel.minFrameIntervalMs })
  : null;

const STORAGE_VISUALIZER_KEY = 'lyricwave_visualizer';
let visualizerMode = findVisualizer(localStorage.getItem(STORAGE_VISUALIZER_KEY) || DEFAULT_VISUALIZER).id;
// The visualizers that follow the words of the song (loom, constellation, sky...)
const songVisuals = new VisualizerPlayer(document.getElementById('reelStage'), {
  onFail: (v) => {
    showAlert(`${v.name} can't run on this device. Showing The Loom instead.`, 'warning');
    setVisualizerMode('loom', { save: false });
  },
  onFinale: (on) => reelContainer.classList.toggle('visual-finale', on)
});
let coverColors = null;
let coverRequest = 0;

/** Hand the current song and its lyrics to the visualizers. */
function updateVisualSong(lyrics) {
  const track = engine.track;
  if (!track) return;
  songVisuals.setSong(buildSong(lyrics, { title: track.title, artist: track.artist, duration: engine.durationSec }));
  songVisuals.setCover(coverColors);
}

/**
 * Lights the song screen with the cover's two most colourful tones (Android). They are pulled to a middle
 * brightness so white text stays readable on them; a black-and-white cover gives a neutral grey light.
 */
function setCoverLight(colors) {
  const root = document.documentElement;
  if (!colors) { root.style.removeProperty('--cover-1'); root.style.removeProperty('--cover-2'); return; }
  const hsl = colors.map((hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, chroma: d };
  }).sort((a, b) => b.chroma - a.chroma);
  const tone = (c, l) => `hsl(${Math.round(c.h)} ${c.chroma < 0.12 ? 4 : 62}% ${l}%)`;
  root.style.setProperty('--cover-1', tone(hsl[0], 52));
  root.style.setProperty('--cover-2', tone(hsl[1], 46));
}

/** Main colours of the cover, so each song gets its own cloth, valley and liquid. */
function loadCoverColors(url) {
  const id = ++coverRequest;
  coverColors = null;
  goldScene?.classList.toggle('has-cover', Boolean(url));
  goldScene?.style.setProperty('--cover', url ? `url(${JSON.stringify(url)})` : 'none');
  songVisuals.setCover(null);
  if (!url) { setCoverLight(null); return; }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = async () => {
    const p = await extractAdaptiveColors(img);
    if (id !== coverRequest) return;
    setCoverLight(p && [p.wave1, p.wave2, p.accent]);
    if (!p) return;
    coverColors = [p.wave1, p.wave2, p.accent];
    songVisuals.setCover(coverColors);
  };
  img.src = url;
}

// Stage / mini player state
let stageOpen = false;          // the full-screen Now Playing stage is showing
let hasTrack = false;           // the engine has a current track (mini player or stage visible)
let stageDismissedByUser = false; // user collapsed the stage: background sources (phone/Last.fm/Spotify) won't re-open it
let sheetOpen = false;          // More sheet
let audioDesired = false;       // audioReactive.enable() has been requested for this stage session
let pseudoFullscreen = false;   // reel fills the window with CSS (no Fullscreen API), see toggleFullscreen()
let fullscreenFallbackTimer = null;
const FULLSCREEN_SETTLE_MS = 800;
let miniUpdatedAt = 0;
let miniRatio = -1;
let shownElapsedText = '';
let shownDurationText = '';
let shownProgressInt = -1;
let reelWordStates = [];        // per reel word: 0 upcoming, 1 current, 2 revealed (-1 = not applied yet)
let shownWordIdx = -2;
let shownWordProgress = -1;
const reelVarCache = { beat: -1, vocal: -1, energy: -1 };
const AUTONOMOUS_SOURCES = new Set(['phone', 'lastfm', 'spotify']);

const clamp01 = (n) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

/** Set a 0..1 CSS variable on the reel only when it moved by more than 0.01 (or settled to 0). */
function setReelVar(name, key, value) {
  const v = clamp01(value);
  if (Math.abs(v - reelVarCache[key]) > 0.01 || (v === 0 && reelVarCache[key] !== 0)) {
    reelVarCache[key] = v;
    reelContainer.style.setProperty(name, v.toFixed(2));
  }
}

/** Per-frame DOM work for the stage: word states plus the C4 CSS hooks (--beat/--vocal/--energy/--word-progress, data-anim). */
let shownLit = -1;
function applyReelState(state, effectiveMs) {
  const style = currentAnimStyle;
  if (reelContainer.dataset.anim !== style) reelContainer.dataset.anim = style;

  // Kinetic, typewriter, blur, wave, neon, gold and flip always play word by word as each word is sung.
  const wordMode = (Boolean(state.wordByWordMode) || WORD_STYLES.has(style)) && style !== 'minimal';
  const currentIdx = state.currentWordIndex;

  for (let i = 0; i < reelWordElements.length; i++) {
    const want = !wordMode ? 2 : (i < currentIdx ? 2 : (i === currentIdx ? 1 : 0));
    if (reelWordStates[i] === want) continue;
    reelWordStates[i] = want;
    const el = reelWordElements[i];
    el.className = want === 2 ? 'reel-word revealed' : (want === 1 ? 'reel-word current' : 'reel-word');
    el.style.setProperty('--word-progress', want === 2 ? '1' : '0');
    if (want === 1) shownWordProgress = -1;
  }

  if (wordMode && currentIdx >= 0 && reelWordElements[currentIdx]) {
    let wp = state.wordProgress;
    if (typeof wp !== 'number') {
      const w = reel.activeWords && reel.activeWords[currentIdx];
      wp = w && w.endMs > w.startMs ? (effectiveMs - w.startMs) / (w.endMs - w.startMs) : 0;
    }
    wp = clamp01(wp);
    if (currentIdx !== shownWordIdx || Math.abs(wp - shownWordProgress) > 0.01) {
      shownWordIdx = currentIdx;
      shownWordProgress = wp;
      reelWordElements[currentIdx].style.setProperty('--word-progress', wp.toFixed(2));
    }
  }

  if (style === 'gold') {
    // The more of the line is lit, the more of the scene its light reveals
    const count = reelWordElements.length;
    const lit = count ? Math.min(count, Math.max(0, currentIdx + 1)) / count : 0;
    if (lit !== shownLit) { shownLit = lit; goldScene?.style.setProperty('--lit', lit.toFixed(2)); }
  }

  const reactive = REACTIVE_STYLES.has(style);
  setReelVar('--beat', 'beat', reactive ? Number(state.beat) : 0);
  setReelVar('--vocal', 'vocal', reactive ? Number(state.vocal) : 0);
  setReelVar('--energy', 'energy', reactive ? Number(state.energy) : 0);
}

/** Stage-only tick work (skipped while the stage is collapsed to the mini player). */
function updateStageTick(tick) {
  const elapsedText = formatMs(tick.positionMs);
  const durationText = formatMs(tick.durationMs);
  if (elapsedText !== shownElapsedText) {
    shownElapsedText = elapsedText;
    timeElapsed.textContent = elapsedText;
  }
  if (durationText !== shownDurationText) {
    shownDurationText = durationText;
    timeDuration.textContent = durationText;
  }
  progressBarFill.style.transform = `scaleX(${(tick.progressPercent / 100).toFixed(4)})`;
  const progressInt = Math.round(tick.progressPercent);
  if (progressInt !== shownProgressInt) {
    shownProgressInt = progressInt;
    progressTrack.setAttribute('aria-valuenow', progressInt);
    progressTrack.setAttribute('aria-valuetext', `${elapsedText} of ${durationText}`);
  }
  updateIntroCountdown(tick);
  const reelState = reel.render(tick.effectiveMs, tick.isPlaying);
  applyReelState(reelState, tick.effectiveMs);
  if (beatVisuals?.active || songVisuals.active) {
    // 'pulse' already pulled this tick's beat frame; other styles don't read it, so pull it here.
    let frame = reelState;
    if (reelState.animationStyle !== 'pulse') {
      try { frame = audioReactive.getFrame(tick.effectiveMs); } catch { frame = null; }
    }
    if (beatVisuals?.active) beatVisuals.render(frame, performance.now());
    if (songVisuals.active) songVisuals.render(frame, tick.effectiveMs);
  }
}

/** Artwork for the stage header and the mini player, with a glyph fallback when missing or broken. */
function setArtwork(url) {
  const clean = sanitizeUrl(url);
  [[trackArt, artPlaceholder], [miniArt, miniArtPlaceholder], [phoneNowArt, phoneNowArtPlaceholder]].forEach(([img, placeholder]) => {
    if (!img) return;
    if (clean) {
      img.onerror = () => {
        img.classList.add('hidden');
        placeholder?.classList.remove('hidden');
      };
      img.src = clean;
      img.classList.remove('hidden');
      placeholder?.classList.add('hidden');
    } else {
      img.onerror = null;
      img.removeAttribute('src');
      img.classList.add('hidden');
      placeholder?.classList.remove('hidden');
    }
  });
  loadCoverColors(clean);
  return clean;
}

/**
 * Credit line for openly licensed songs (Free music): license, creator and host, linked to the
 * license and the song's page. CC licenses require it wherever the song plays; hidden otherwise.
 */
function renderTrackLicense(track) {
  if (!trackLicense) return;
  const ot = track?.openTrack;
  if (!ot) {
    trackLicense.replaceChildren();
    trackLicense.classList.add('hidden');
    return;
  }
  const link = (text, href) => {
    const clean = sanitizeUrl(href);
    if (!clean || !/^https:/i.test(clean)) {
      const span = document.createElement('span');
      span.textContent = text;
      return span;
    }
    const a = document.createElement('a');
    a.href = clean;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    return a;
  };
  const parts = [link(ot.licenseLabel || ot.license, ot.licenseUrl)];
  if (ot.creator) parts.push(link(ot.creator, ot.creatorUrl));
  if (ot.provider) parts.push(link(`via ${ot.provider}`, ot.landingUrl));
  const nodes = [];
  parts.forEach((el, i) => {
    if (i) nodes.push(document.createTextNode(' · '));
    nodes.push(el);
  });
  trackLicense.replaceChildren(...nodes);
  trackLicense.title = ot.attribution || '';
  trackLicense.classList.remove('hidden');
}

// Free music queue ("Play all", auto-advance, Next / Previous, shuffle). See queue.js.
const playQueue = new PlayQueue();
const sheetQueueSection = document.getElementById('sheetQueueSection');
const btnQueueNext = document.getElementById('btnQueueNext');
const btnQueuePrev = document.getElementById('btnQueuePrev');
const btnQueueShuffle = document.getElementById('btnQueueShuffle');
const queueNextHint = document.getElementById('queueNextHint');
const queueShuffleHint = document.getElementById('queueShuffleHint');

function playQueueItem(item) {
  const track = item ? playableOpenTrack(item) : null;
  if (!track) return false;
  // Reconnecting would stop the source and report it idle, which collapses the stage between songs
  if (engine.currentSource !== searchSource) engine.connectSource(searchSource);
  searchSource.selectTrack(track, true);
  return true;
}

function playNextInQueue() {
  if (!playQueue.hasNext) return false;
  return playQueueItem(playQueue.next());
}

/** Previous restarts the song after its first few seconds, like most players. */
function playPreviousInQueue() {
  if (!playQueue.active) return false;
  const positionSec = engine.track ? engine.getEffectivePositionMs() / 1000 : 0;
  if (positionSec > RESTART_THRESHOLD_SEC || !playQueue.hasPrevious) {
    engine.seek(0);
    return true;
  }
  return playQueueItem(playQueue.previous());
}

/** Show / hide the queue rows in the More sheet and the lock-screen Next / Previous buttons. */
function updateQueueControls() {
  const on = playQueue.active;
  sheetQueueSection?.classList.toggle('hidden', !on);
  btnQueueShuffle?.classList.toggle('hidden', playQueue.length < 3);
  if (btnQueueNext) btnQueueNext.disabled = !playQueue.hasNext;
  if (queueNextHint) {
    const next = playQueue.upNext;
    queueNextHint.textContent = on
      ? (next ? `${playQueue.position} of ${playQueue.length} · Up next: ${next.title}` : `${playQueue.position} of ${playQueue.length} · Last song`)
      : '';
  }
  btnQueueShuffle?.setAttribute('aria-pressed', playQueue.shuffle ? 'true' : 'false');
  if (queueShuffleHint) queueShuffleHint.textContent = playQueue.shuffle ? 'On' : 'Off';
  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('nexttrack', on && playQueue.hasNext ? () => playNextInQueue() : null);
      navigator.mediaSession.setActionHandler('previoustrack', on ? () => playPreviousInQueue() : null);
    } catch {}
  }
}

btnQueueNext?.addEventListener('click', () => { playNextInQueue(); updateQueueControls(); });
btnQueuePrev?.addEventListener('click', () => { playPreviousInQueue(); updateQueueControls(); });
btnQueueShuffle?.addEventListener('click', () => {
  playQueue.setShuffle(!playQueue.shuffle);
  updateQueueControls();
});

// Your lyrics: lyrics the user saved for a song are used before LRCLIB (see user-lyrics.js).
const userLyricsStore = new UserLyricsStore();
setUserLyricsProvider((track) => userLyricsStore.lyricsFor(track));

// Library (open track collector): every played song is stored in IndexedDB and matched to MusicBrainz.
const libraryCollector = new LibraryCollector({
  mb: new MusicBrainzClient({ apiBase: (CONFIG && CONFIG.API_BASE_URL) ? CONFIG.API_BASE_URL : '' }),
  onChange: () => libraryView?.refresh(),
  onResolved: (track, row) => {
    // Hand the stable ids back to the song on screen so later lookups key on the same thing.
    const live = engine?.track;
    if (!live || live.id !== track.id || !row?.mbid) return;
    live.mbid = row.mbid;
    if (row.isrc) live.isrc = row.isrc;
    live.stableId = row.id;
  }
});
let libraryView = null;
const miniLyrics = (IS_DESKTOP_APP || MiniLyricsWindow.isSupported()) ? new MiniLyricsWindow({ onToggle: () => engine.togglePlay() }) : null;

const SOURCE_BADGES = { mic: 'HEARD', phone: 'LIVE', spotify: 'SPOTIFY', chart: 'CHARTS', library: 'LIBRARY', search: 'LYRICS' };

/** Fill in missing cover art (mic results and LRCLIB rows often come without one). */
async function ensureAlbumArt(track) {
  if (track.albumArt || track.openTrack || !navigator.onLine) return;
  const url = await findAlbumArt(track, { country: storeCountry });
  if (!url || engine.track?.id !== track.id || engine.track.albumArt) return;
  engine.track.albumArt = url;
  const clean = setArtwork(url);
  if (currentTheme === 'adaptive') applyAlbumAdaptivePalette(clean || null);
  saveRecentSong(engine.track);
  updateMediaSessionMetadata(engine.track);
}

const engine = new UnifiedSyncEngine({
  onTrackChange: (track) => {
    hasTrack = true;
    document.documentElement.dataset.source = track.source || '';
    // The welcome hint has done its job once lyrics are on screen.
    if (firstRunHint && !firstRunHint.classList.contains('hidden')) {
      firstRunHint.classList.add('hidden');
      try { localStorage.setItem(STORAGE_FIRST_RUN_DISMISSED_KEY, 'true'); } catch {}
    }
    // Re-sync / auto re-listen record a new mic sample: only meaningful for songs the mic identified.
    const fromMic = track.source === 'mic';
    btnResync?.classList.toggle('hidden', !fromMic);
    btnToggleAutoRelisten?.classList.toggle('hidden', !fromMic);

    const artistText = track.artists || track.artist || '';
    trackTitle.textContent = track.title;
    trackTitle.title = track.title;
    trackArtist.textContent = artistText;
    trackAlbum.textContent = track.album || '';
    trackAlbum.classList.toggle('hidden', !track.album);
    renderTrackLicense(track);
    stopLoop();
    refreshFavorite();
    updateSongLinks(track);
    miniLyrics?.update({ title: track.title, artist: artistText, prev: '', line: '', next: '', sub: '' });
    if (miniTitle) miniTitle.textContent = track.title;
    if (miniArtist) miniArtist.textContent = artistText;
    if (phoneNowTitle) phoneNowTitle.textContent = track.title;
    if (phoneNowArtist) phoneNowArtist.textContent = artistText;
    btnMiniOpen?.setAttribute('aria-label', `Open now playing: ${track.title}${artistText ? ` by ${artistText}` : ''}`);

    if (track.isApproximate || track.source === 'lastfm') {
      trackSourceBadge.textContent = track.source === 'lastfm' ? 'LAST.FM' : 'APPROXIMATE';
      trackSourceBadge.title = 'The exact position is not known. Tap the line you hear to sync.';
    } else if (track.openTrack) {
      trackSourceBadge.textContent = 'FREE MUSIC';
      trackSourceBadge.title = 'Openly licensed song from Openverse';
    } else {
      trackSourceBadge.textContent = SOURCE_BADGES[track.source] || 'LYRICS';
      trackSourceBadge.title = '';
    }

    const cleanArt = setArtwork(track.albumArt);
    ensureAlbumArt(track).catch(() => {});
    // If user is on Album Adaptive theme, extract and apply palette immediately
    if (currentTheme === 'adaptive') {
      applyAlbumAdaptivePalette(cleanArt || null);
    }

    updateOffsetUI();
    miniRatio = -1;
    shownElapsedText = '';
    shownDurationText = '';
    shownProgressInt = -1;
    audioReactive.setPlaying(Boolean(engine.isPlaying));

    // A new track opens the stage. Background sources (phone / Last.fm / Spotify) only do so until the
    // user has collapsed it once, so the next song never yanks the UI back open.
    if (!stageOpen) {
      const userDriven = !AUTONOMOUS_SOURCES.has(track.source);
      if (userDriven) stageDismissedByUser = false;
      if (userDriven || !stageDismissedByUser) openStage({ auto: true });
      else updateStageChrome();
    }

    // Playing anything that isn't the queue's current song ends the Free music queue
    if (playQueue.active && !playQueue.isCurrent(track.id)) playQueue.clear();
    updateQueueControls();

    // Persist song to recently identified list
    saveRecentSong(track);
    // Collect it into the Library (matching to MusicBrainz runs in the background, 1 request/s)
    libraryCollector.collect(track)
      .then(() => refreshFavorite())
      .catch((err) => console.warn('Library collect failed:', err));

    // Update Media Session API metadata & Lock screen controls
    updateMediaSessionMetadata(track);

    // Request Screen Wake Lock if playing
    if (engine.isPlaying || track.isPlaying) {
      requestWakeLock();
    }

    requestAnimationFrame(() => reel.resizeCanvas());
  },

  onPlaybackChange: (isPlaying) => {
    if (isPlaying) {
      playStateDot.classList.remove('paused');
      playStateText.textContent = 'Playing';
      iconPlay.classList.add('hidden');
      iconPause.classList.remove('hidden');
      requestWakeLock();
    } else {
      playStateDot.classList.add('paused');
      playStateText.textContent = 'Paused';
      iconPlay.classList.remove('hidden');
      iconPause.classList.add('hidden');
      releaseWakeLock();
    }
    btnPlayPause?.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    btnMiniPlay?.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    setUseIcon(miniPlayUse, isPlaying ? 'pause' : 'play');
    audioReactive.setPlaying(isPlaying);

    updateMediaSessionPlaybackState(isPlaying);
    miniLyrics?.update({ playing: isPlaying });
  },

  onLyricsLoaded: (lyrics) => {
    renderLyricsState(lyrics);
    updateVisualSong(lyrics);
    if (lyrics?.rights?.trackingUrl) new Image().src = lyrics.rights.trackingUrl; // Musixmatch counts each view
    if (engine.track?.source === 'mic' && lyrics?.status === 'not_found') {
      // Often a re-upload ("remix", "slowed") of a song that does have lyrics
      mic.findOriginal(async (t) => ['synced', 'plain'].includes((await fetchLyrics(t)).status)).catch(() => {});
    } else if (lyrics && lyrics.status !== 'loading') {
      mic.matchedAudio = null;
    }
    currentReelLineIndex = -1;
    requestTranslations(lyrics);
    requestMeanings(lyrics);
    audioReactive.setLyrics(lyrics && lyrics.status === 'synced' ? lyrics.syncedLines : []);
    updateBeatSyncUI();
  },

  onLineChange: (lineIndex, line) => {
    // 1. Highlight line in scrolling view
    for (let i = 0; i < lineElements.length; i++) {
      const el = lineElements[i];
      if (i < lineIndex) {
        el.className = 'lyric-line past-line';
      } else if (i === lineIndex) {
        el.className = 'lyric-line active-line';
      } else {
        el.className = 'lyric-line upcoming-line';
      }
    }

    if (stageOpen) centerActiveLine(prefersReducedMotion() ? 'auto' : 'smooth');

    // 2. Update OLED Reel Centered Box
    updateReelLine(lineIndex);
  },

  onTick: (tick) => {
    keepLoop(tick);
    // Mini player progress line: ~4 updates per second is plenty for a 2px bar.
    const now = performance.now();
    if (hasTrack && now - miniUpdatedAt >= 250) {
      miniUpdatedAt = now;
      const ratio = clamp01(tick.progressPercent / 100);
      if (Math.abs(ratio - miniRatio) > 0.0005) {
        miniRatio = ratio;
        miniProgressFill?.style.setProperty('--p', ratio.toFixed(4));
      }
    }

    if (stageOpen || isReelFullscreen()) {
      updateStageTick(tick);
    }

    // Developer Mode Diagnostics (localhost or ?dev=1)
    if (devDbgRawMs && isDevMode()) {
      devDbgRawMs.textContent = `${tick.rawMs.toLocaleString()} ms`;
      devDbgEstimatedMs.textContent = `${tick.positionMs.toLocaleString()} ms`;
      const driftSign = tick.driftMs >= 0 ? '+' : '';
      devDbgDriftMs.textContent = `${driftSign}${tick.driftMs} ms`;
      devDbgLatencyMs.textContent = `${spotifySource?.lastLatencyMs || 0} ms`;
      devDbgPollStatus.textContent = spotifySource?.lastPollStatus || 'Active';
      devDbgPlayState.textContent = tick.isPlaying ? 'PLAYING' : 'PAUSED';
    }

    // Diagnostics readout (if enabled in settings)
    if (settingDebugMode && settingDebugMode.checked) {
      dbgPositionMs.textContent = `${tick.positionMs.toLocaleString()} ms`;
      dbgEffectiveMs.textContent = `${tick.effectiveMs.toLocaleString()} ms`;
      dbgActiveLine.textContent = tick.activeLineIndex >= 0 ? `#${tick.activeLineIndex + 1}` : 'Intro';
      dbgSource.textContent = engine.track?.source?.toUpperCase() || 'Ready';
    }
  },

  onIdle: () => {
    hasTrack = false;
    stopLoop();
    miniLyrics?.update({ title: '', artist: '', prev: '', line: '', next: '', sub: '' });
    miniRatio = -1;
    audioReactive.setPlaying(false);
    if (stageOpen) closeStage({ restoreFocus: false });
    else updateStageChrome();
    // Make sure the panel for the active tab is showing again.
    showActivePanels();
    releaseWakeLock();
    updateMediaSessionMetadata(null);
  },

  onSongEnd: (finishedTrack) => {
    // If user is on the Microphone source, auto re-listen to detect the next song
    // Only for songs the mic itself identified — never switch the mic on after a search,
    // chart or recent-song playback just because the Mic tab happens to be selected.
    if (activeTab === 'mic' && finishedTrack?.source === 'mic' && !mic.isListening && !document.hidden) {
      micStatusTitle.textContent = 'Listening for the next song';
      mic.start();
    }
  },

  onError: (err) => {
    const msg = typeof err === 'string' ? err : (err?.message || 'Sync error occurred.');
    console.warn('Sync engine error:', msg);
    showAlert(msg, 'warning');
  }
});

// Start the engine loop
engine.start();

// =====================================================================
// Stage (Now Playing) / Mini player / More sheet
// =====================================================================

/** Scroll the full lyrics list so the active line is centred (inside the list only; the page never jumps). */
function centerActiveLine(behavior = 'auto') {
  const idx = engine.activeLineIndex;
  const el = idx >= 0 ? lineElements[idx] : null;
  if (!el || !lyricsViewport || !lyricsViewport.clientHeight) return;
  const targetScroll = el.offsetTop - (lyricsViewport.clientHeight / 2) + (el.clientHeight / 2);
  lyricsViewport.scrollTo({ top: Math.max(0, targetScroll), behavior });
}

/** Mirror stageOpen / hasTrack into the DOM: stage visibility, mini player, body hooks, background inertness. */
function updateStageChrome() {
  const showMini = hasTrack && !stageOpen;
  activePlaybackView.classList.toggle('hidden', !stageOpen);
  activePlaybackView.classList.toggle('is-open', stageOpen);
  miniPlayer?.classList.toggle('hidden', !showMini);
  phoneNowCard?.classList.toggle('hidden', !hasTrack);
  document.body.classList.toggle('stage-open', stageOpen);
  document.body.classList.toggle('has-mini-player', showMini);
  // Everything behind the stage is out of reach for keyboard and screen readers while it is open.
  if (appContainer && 'inert' in appContainer) appContainer.inert = stageOpen;
  btnMoreSheet?.setAttribute('aria-expanded', sheetOpen ? 'true' : 'false');
}

/** Show only the panel(s) that belong to the active tab (used when the stage collapses or playback ends). */
function showActivePanels() {
  if (stageOpen) return;
  Object.keys(tabPanels).forEach((key) => {
    const el = tabPanels[key];
    if (!el) return;
    let visible = key === activeTab;
    if (key === 'lastfm' || key === 'spotify') visible = activeTab === 'connect' && key === activeConnectSubTab;
    el.classList.toggle('hidden', !visible);
  });
}

// --- History integration: Android Back (WebView goBack) closes the sheet, then the stage, then leaves the app.
// Each history entry we push carries the full overlay stack in its state ({ lwNav: ['stage','sheet'] }), so
// popstate reconciles the UI with whatever entry the browser actually landed on — no counters to drift.
let navStack = [];
let navTraversalPending = false;
let navTraversalTimer = null;
const navPushQueue = [];

function pushNav(name) {
  if (navTraversalPending) {
    // A programmatic history.go() hasn't landed yet; pushing now would be undone by it.
    navPushQueue.push(name);
    return;
  }
  try {
    navStack = [...navStack, name];
    history.pushState({ lwNav: navStack }, '');
  } catch {}
}

function finishNavTraversal() {
  navTraversalPending = false;
  if (navTraversalTimer) { clearTimeout(navTraversalTimer); navTraversalTimer = null; }
  const queued = navPushQueue.splice(0);
  queued.forEach((name) => {
    // Only re-push overlays that are still open.
    if ((name === 'stage' && stageOpen) || (name === 'sheet' && sheetOpen) || (name === 'fs' && pseudoFullscreen)) pushNav(name);
  });
}

/** Remove the history entries from `name` upwards (used when closing programmatically). */
function unwindNav(name) {
  const idx = navStack.lastIndexOf(name);
  if (idx < 0) return;
  const n = navStack.length - idx;
  navStack = navStack.slice(0, idx);
  navTraversalPending = true;
  // If the browser never reports the traversal (entry gone after a reload/redirect), don't block forever.
  navTraversalTimer = setTimeout(finishNavTraversal, 600);
  try {
    history.go(-n);
  } catch {
    finishNavTraversal();
  }
}

window.addEventListener('popstate', (event) => {
  const landed = Array.isArray(event.state?.lwNav) ? event.state.lwNav : [];
  navStack = [...landed];
  // Close whatever is open but not part of the entry we landed on (closing is idempotent).
  // Fullscreen opened while a programmatic traversal was still landing (e.g. the More sheet closing as
  // Fullscreen is tapped) has its entry queued, not yet pushed: that landing is not a Back from fullscreen.
  if (pseudoFullscreen && !landed.includes('fs') && !navPushQueue.includes('fs')) {
    setPseudoFullscreen(false, { fromHistory: true });
  }
  if (sheetOpen && !landed.includes('sheet')) closeMoreSheet({ fromHistory: true });
  if (stageOpen && !landed.includes('stage')) closeStage({ fromHistory: true, userInitiated: !navTraversalPending });
  if (navTraversalPending) finishNavTraversal();
});

function openStage({ auto = false, focus = true } = {}) {
  if (!hasTrack || stageOpen) return;
  stageOpen = true;
  stageDismissedByUser = false;
  Object.values(tabPanels).forEach((el) => el?.classList.add('hidden'));
  updateStageChrome();
  pushNav('stage');
  shownElapsedText = '';
  shownDurationText = '';
  shownProgressInt = -1;
  reelWordStates.fill(-1);
  requestAnimationFrame(() => {
    reel.resizeCanvas();
    centerActiveLine('auto');
  });
  syncAudioReactive();
  if (focus) btnStageCollapse?.focus({ preventScroll: true });
}

function closeStage({ restoreFocus = true, fromHistory = false, userInitiated = false } = {}) {
  if (!stageOpen) return;
  if (sheetOpen) closeMoreSheet({ restoreFocus: false, skipHistory: true });
  clearFullscreenFallback();
  if (document.fullscreenElement) {
    try { document.exitFullscreen?.()?.catch?.(() => {}); } catch {}
  }
  // Leaving the stage also leaves fullscreen; its history entry sits above 'stage' and goes with it.
  setPseudoFullscreen(false, { skipHistory: true });
  stageOpen = false;
  if (userInitiated) stageDismissedByUser = true;
  showActivePanels();
  updateStageChrome();
  syncAudioReactive();
  if (!fromHistory) unwindNav('stage');
  if (restoreFocus && hasTrack) btnMiniOpen?.focus({ preventScroll: true });
}

btnStageCollapse?.addEventListener('click', () => {
  haptic('light');
  closeStage({ userInitiated: true });
});
btnPhoneNowOpen?.addEventListener('click', () => {
  haptic('light');
  openStage();
});
// Tapping anywhere on the mini player (art, text, empty space) opens the stage; Enter/Space work via #btnMiniOpen.
miniPlayer?.addEventListener('click', (e) => {
  if (e.target.closest('.mini-play')) return;
  openStage();
});
btnMiniPlay?.addEventListener('click', (e) => {
  e.stopPropagation();
  haptic('light');
  engine.togglePlay();
});

// --- Audio-reactive lifecycle: on while the stage is open (and the app visible) for beat-synced styles.
function wantAudioReactive() {
  if (!stageOpen || document.hidden) return false;
  // Fullscreen always runs the beat visuals, whatever the lyric animation style.
  return REACTIVE_STYLES.has(currentAnimStyle) || isReelFullscreen();
}

/** Start/stop audio-reactive analysis to match the UI state. Resolves to the resulting mode. */
function syncAudioReactive({ requestPermission = false } = {}) {
  if (!wantAudioReactive()) {
    if (audioDesired) {
      audioDesired = false;
      audioReactive.disable();
    }
    updateBeatSyncUI();
    return Promise.resolve(audioReactive.mode);
  }
  if (audioDesired && !requestPermission) return Promise.resolve(audioReactive.mode);
  audioDesired = true;
  // Without requestPermission this only goes native when Android already granted RECORD_AUDIO (no prompt);
  // otherwise it runs on the lyric rhythm until the user taps "Enable audio mode".
  return audioReactive.enable({ requestPermission })
    .catch(() => audioReactive.mode)
    .then((mode) => {
      updateBeatSyncUI();
      return mode;
    });
}

audioReactive.onModeChange = () => updateBeatSyncUI();

document.addEventListener('visibilitychange', () => {
  syncAudioReactive();
});

function updateBeatSyncUI() {
  const mode = audioReactive.mode;
  const reactiveStyle = REACTIVE_STYLES.has(currentAnimStyle);
  const nativeOk = AudioReactive.isNativeAvailable();
  if (beatSyncStatus) {
    beatSyncStatus.textContent = mode === 'audio' ? 'Following the music'
      : (mode === 'lyrics' ? 'Following lyric rhythm' : 'Off');
  }
  if (beatSyncHint) {
    let hint;
    if (!reactiveStyle) hint = 'Pulse and Karaoke follow the beat and the vocals. Pick one of them to turn beat sync on.';
    else if (mode === 'audio') hint = 'Reacting to the music playing on this phone. Audio is analysed live and never recorded.';
    else if (nativeOk) hint = 'Using the lyric timing as a stand-in. Enable audio mode to follow the real music.';
    else hint = 'Using the lyric timing to estimate the beat. Audio mode is available in the Android app.';
    beatSyncHint.textContent = hint;
  }
  btnEnableAudioMode?.classList.toggle('hidden', !(reactiveStyle && nativeOk && mode !== 'audio'));
}

// --- Lyric text: font and colour overrides (scoped to the reel; 'default' / 'theme' follow the theme)
const LYRIC_FONTS = {
  default: '',
  serif: '"Playfair Display", Georgia, serif',
  modern: '"Inter", -apple-system, system-ui, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
  bold: '"Anton", Impact, "Arial Black", sans-serif',
  soft: '"Fraunces", Georgia, serif'
};
const LYRIC_COLORS = {
  theme: '',
  white: '#ffffff',
  cyan: '#22d3ee',
  pink: '#f472b6',
  gold: '#fbbf24',
  green: '#4ade80',
  violet: '#a78bfa'
};

function markChoice(buttons, attr, value) {
  buttons.forEach((btn) => {
    const on = btn.dataset[attr] === value;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}

function applyLyricFont(id, { persist = true } = {}) {
  const key = Object.hasOwn(LYRIC_FONTS, id) ? id : 'default';
  if (persist) safeSet(STORAGE_LYRIC_FONT_KEY, key);
  if (LYRIC_FONTS[key]) reelContainer.style.setProperty('--reel-font', LYRIC_FONTS[key]);
  else reelContainer.style.removeProperty('--reel-font');
  markChoice(lyricFontButtons, 'lyricFont', key);
}

function applyLyricColor(id, { persist = true } = {}) {
  const key = Object.hasOwn(LYRIC_COLORS, id) ? id : 'theme';
  if (persist) safeSet(STORAGE_LYRIC_COLOR_KEY, key);
  const color = LYRIC_COLORS[key];
  ['--reel-text-color', '--reel-word-revealed', '--reel-word-unrevealed', '--accent'].forEach((name) => {
    if (!color) reelContainer.style.removeProperty(name);
  });
  if (color) {
    reelContainer.style.setProperty('--reel-text-color', color);
    reelContainer.style.setProperty('--reel-word-revealed', color);
    reelContainer.style.setProperty('--reel-word-unrevealed', `color-mix(in srgb, ${color} 38%, transparent)`);
    reelContainer.style.setProperty('--accent', color);
  }
  markChoice(lyricColorButtons, 'lyricColor', key);
}

lyricFontButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    haptic('light');
    applyLyricFont(btn.dataset.lyricFont);
  });
});
lyricColorButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    haptic('light');
    applyLyricColor(btn.dataset.lyricColor);
  });
});

// --- Lyric animation style
function setAnimStyle(style, { persist = true } = {}) {
  if (!ANIM_STYLES.includes(style)) style = DEFAULT_ANIM_STYLE;
  currentAnimStyle = style;
  if (persist) safeSet(STORAGE_ANIM_KEY, style);
  reel.setAnimationStyle(style);
  reelContainer.dataset.anim = style;
  animStyleButtons.forEach((btn) => {
    const on = btn.dataset.animStyle === style;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  reelWordStates.fill(-1); // re-apply word states (Minimal shows the whole line)
  syncAudioReactive();
  updateBeatSyncUI();
}

animStyleButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    haptic('light');
    setAnimStyle(btn.dataset.animStyle);
  });
});

btnEnableAudioMode?.addEventListener('click', async () => {
  haptic('light');
  btnEnableAudioMode.disabled = true;
  try {
    const mode = await syncAudioReactive({ requestPermission: true });
    if (mode === 'audio') showAlert('Audio mode is on. Lyrics now follow the music.', 'success');
    else showAlert('Audio mode is not available right now, so beat sync follows the lyric rhythm.', 'warning');
  } finally {
    btnEnableAudioMode.disabled = false;
    updateBeatSyncUI();
  }
});

// --- More sheet
function trapFocusVisible(container, event) {
  if (event.key !== 'Tab') return;
  const focusables = Array.from(container.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
    .filter((el) => el.offsetParent !== null);
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!container.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function openMoreSheet() {
  if (sheetOpen || !stageOpen || !moreSheetBackdrop) return;
  sheetOpen = true;
  moreSheetBackdrop.classList.remove('hidden');
  moreSheetBackdrop.setAttribute('aria-hidden', 'false');
  btnMoreSheet?.setAttribute('aria-expanded', 'true');
  if ('inert' in activePlaybackView) activePlaybackView.inert = true;
  updateBeatSyncUI();
  updateOffsetUI();
  btnLoopPart?.classList.toggle('hidden', engine.currentSource !== searchSource || engine.lyricsData?.status !== 'synced');
  pushNav('sheet');
  setTimeout(() => { if (sheetOpen) btnCloseMoreSheet?.focus(); }, 50);
}

function closeMoreSheet({ restoreFocus = true, skipHistory = false, fromHistory = false } = {}) {
  if (!sheetOpen) return;
  sheetOpen = false;
  moreSheetBackdrop.classList.add('hidden');
  moreSheetBackdrop.setAttribute('aria-hidden', 'true');
  btnMoreSheet?.setAttribute('aria-expanded', 'false');
  if ('inert' in activePlaybackView) activePlaybackView.inert = false;
  if (!skipHistory && !fromHistory) unwindNav('sheet');
  if (restoreFocus && stageOpen) btnMoreSheet?.focus({ preventScroll: true });
}

btnMoreSheet?.addEventListener('click', openMoreSheet); // haptic tick comes from the dock listener
btnCloseMoreSheet?.addEventListener('click', () => closeMoreSheet());
moreSheetBackdrop?.addEventListener('click', (e) => {
  if (e.target === moreSheetBackdrop) closeMoreSheet();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && sheetOpen && moreSheet) trapFocusVisible(moreSheet, e);
});

// Swipe the sheet's handle down to dismiss it
if (moreSheetHandle && moreSheet) {
  let startY = 0;
  let currentY = 0;
  moreSheetHandle.addEventListener('touchstart', (e) => {
    startY = e.touches[0].clientY;
    currentY = startY;
  }, { passive: true });
  moreSheetHandle.addEventListener('touchmove', (e) => {
    currentY = e.touches[0].clientY;
    const deltaY = currentY - startY;
    if (deltaY > 0) moreSheet.style.transform = `translateY(${deltaY}px)`;
  }, { passive: true });
  moreSheetHandle.addEventListener('touchend', () => {
    const deltaY = currentY - startY;
    moreSheet.style.transform = '';
    if (deltaY > 60) closeMoreSheet();
    startY = 0;
    currentY = 0;
  });
}

// =====================================================================
// Input Source 1: Microphone Recognition
// =====================================================================

const mic = new MicSource({
  provider: localStorage.getItem('lyricwave_recognition_provider') || CONFIG.RECOGNITION_PROVIDER || 'shazam',
  onStatusChange: (statusText, statusType) => {


    micStatusSubtitle.textContent = statusText;
    if (statusType === 'success') {
      micStatusTitle.textContent = 'Found!';
    } else if (statusType === 'working') {
      if (/match|identif/i.test(statusText)) {
        micStatusTitle.textContent = 'Matching...';
      } else {
        micStatusTitle.textContent = 'Listening...';
      }
    }
  },

  onAudioLevel: (normalizedLevel) => {
    // 1. Scale microphone orb and drive dynamic outer ring ripple
    const scale = 1 + (normalizedLevel * 0.25);
    btnMicListen.style.transform = `scale(${scale})`;

    if (micRingPulse) {
      micRingPulse.style.transform = `scale(${1 + (normalizedLevel * 0.6)})`;
      micRingPulse.style.opacity = (0.2 + (normalizedLevel * 0.8)).toFixed(2);
      micRingPulse.style.borderColor = 'var(--accent)';
    }

    // 2. Drive live audio level meter width
    if (micLevelFill) {
      const pct = Math.min(100, Math.round(normalizedLevel * 100));
      micLevelFill.style.width = `${pct}%`;
    }
  },

  onCountdown: (secondsRemaining, totalSeconds = 5) => {
    if (micCountdownText) {
      micCountdownText.textContent = `Listening... ${secondsRemaining}s`;
    }
    if (micCountdownCircle) {
      const circumference = 314.16;
      // Countdown progress fraction
      const fraction = Math.max(0, Math.min(1, (totalSeconds - secondsRemaining) / totalSeconds));
      micCountdownCircle.style.strokeDashoffset = (circumference * fraction).toFixed(2);
    }
  },

  onListeningStateChange: (isListening) => {
    btnMicListen.classList.toggle('listening', isListening);
    const orbContainer = btnMicListen.closest('.mic-orb-container');
    if (orbContainer) orbContainer.classList.toggle('listening', isListening);

    micCountdownWrap.classList.toggle('hidden', !isListening);
    micLevelMeterWrap.classList.toggle('hidden', !isListening);
    micActionRow.classList.toggle('hidden', !isListening);

    if (!isListening) {
      btnMicListen.style.transform = '';
      if (micRingPulse) {
        micRingPulse.style.transform = '';
        micRingPulse.style.opacity = '';
      }
      if (micLevelFill) micLevelFill.style.width = '0%';
      if (micCountdownCircle) {
        micCountdownCircle.style.strokeDashoffset = '0';
      }
    }
  },

  // Fired by MicSource just before it hands the track to the engine via onTrackChange.
  onIdentified: (track) => {
    micStatusTitle.textContent = 'Found!';
    micStatusSubtitle.textContent = `${track.title} by ${track.artist || track.artists}`;
    haptic('success');

    // Route mic results into the sync engine. start:false — connecting must never
    // start another recording (that used to double-record every identification).
    if (engine.currentSource !== mic) {
      engine.connectSource(mic, { start: false, syncCurrent: false });
    }
    // The engine's onTrackChange opens the stage for the identified song.
  },

  onError: (errMsg, errorType) => {
    btnMicListen.classList.remove('listening');
    btnMicListen.style.transform = '';
    micStatusTitle.textContent = 'Tap to Listen';
    micStatusSubtitle.textContent = errMsg;

    // Helpful visual alert with actionable retry
    if (errorType === 'denied') {
      micStatusTitle.textContent = 'Microphone Blocked';
      if (IS_NATIVE_APP) {
        micStatusSubtitle.innerHTML = `Microphone access is off for LyricWave. Open <strong>Settings → Apps → LyricWave → Permissions</strong>, allow <strong>Microphone</strong>, then tap Retry.`;
        showAlert('The microphone is off. Allow it in Android Settings → Apps → LyricWave → Permissions, then tap Retry.', 'warning');
      } else {
        micStatusSubtitle.innerHTML = `Microphone access was blocked. Click the <strong>lock/tune icon</strong> in your browser address bar and set Microphone to <strong>Allow</strong>, then tap Retry.`;
        showAlert('The microphone is blocked. Allow it from the lock icon in the address bar, then tap Retry.', 'warning');
      }
      if (micActionRow) {
        micActionRow.classList.remove('hidden');
        micActionRow.innerHTML = `<button id="btnMicRetryPermission" class="btn btn-sm btn-spotify" type="button">${icon('refresh', 'sm')} Retry Mic</button>`;
        const btnRetry = document.getElementById('btnMicRetryPermission');
        if (btnRetry) {
          btnRetry.addEventListener('click', () => {
            micStatusTitle.textContent = 'Tap to Listen';
            micStatusSubtitle.textContent = 'Identifies any song playing from speakers, radio or TV near you.';
            micActionRow.innerHTML = `<button id="btnMicCancel" class="btn btn-sm btn-ghost" type="button">Cancel</button>`;
            document.getElementById('btnMicCancel')?.addEventListener('click', () => mic.stop());
            mic.start();
          });
        }
      }
    } else if (errorType === 'too_quiet' || errorType === 'no_match') {
      micStatusTitle.textContent = errorType === 'no_match' ? 'No match' : 'Too quiet';
      if (stageOpen) {
        showAlert(errMsg, 'warning'); // an automatic re-listen: the Listen panel isn't on screen
      } else if (micActionRow) {
        micActionRow.classList.remove('hidden');
        micActionRow.innerHTML = `
          <button id="btnMicAgain" class="btn btn-sm btn-spotify" type="button">${icon('mic', 'sm')} Try again</button>
          <button id="btnMicSearch" class="btn btn-sm btn-ghost" type="button">${icon('search', 'sm')} Search by name</button>`;
        document.getElementById('btnMicAgain')?.addEventListener('click', () => btnMicListen.click());
        document.getElementById('btnMicSearch')?.addEventListener('click', () => {
          document.getElementById('tabSearch')?.click();
          searchInput?.focus({ preventScroll: true });
        });
      }
    } else {
      showAlert(errMsg, 'warning');
    }
  }
});

// Explicit user gesture on "Listen"
btnMicListen.addEventListener('click', () => {
  if (mic.isListening) {
    mic.stop();
    micStatusTitle.textContent = 'Tap to Listen';
    micStatusSubtitle.textContent = 'Identifies any song playing from speakers, radio or TV near you.';
    return;
  }

  // Clear any leftover blocked/error text immediately
  micStatusTitle.textContent = 'Tap to Listen';
  micStatusSubtitle.textContent = 'Identifies any song playing from speakers, radio or TV near you.';
  micActionRow.innerHTML = `<button id="btnMicCancel" class="btn btn-sm btn-ghost" type="button">Cancel</button>`;
  document.getElementById('btnMicCancel')?.addEventListener('click', () => mic.stop());

  // If user hasn't seen the consent disclosure yet, show modal first
  if (!MicSource.hasConsent()) {
    micConsentBackdrop.classList.remove('hidden');
  } else {
    mic.start();
  }
});

// Cancel button while listening
btnMicCancel.addEventListener('click', () => {
  mic.stop();
  micStatusTitle.textContent = 'Tap to Listen';
  micStatusSubtitle.textContent = 'Listening canceled. Tap to try again.';
});

// Consent Modal Handlers
btnShowMicConsent.addEventListener('click', () => {
  micConsentBackdrop.classList.remove('hidden');
});

btnCloseMicConsent.addEventListener('click', () => {
  micConsentBackdrop.classList.add('hidden');
});

btnCancelMicConsent.addEventListener('click', () => {
  micConsentBackdrop.classList.add('hidden');
});

btnAcceptMicConsent.addEventListener('click', () => {
  MicSource.setConsent(true);
  micConsentBackdrop.classList.add('hidden');
  // Start recording immediately following the user tap
  mic.start();
});

micConsentBackdrop.addEventListener('click', (e) => {
  if (e.target === micConsentBackdrop) {
    micConsentBackdrop.classList.add('hidden');
  }
});

// Re-sync Button (Acoustic re-anchor / song change detection)
if (btnResync) {
  btnResync.addEventListener('click', async () => {
    haptic('light');
    closeMoreSheet();
    btnResync.classList.add('syncing');
    btnResync.disabled = true;
    showAlert('Listening again to line up the lyrics…', 'info');

    try {
      await mic.resync();
    } finally {
      setTimeout(() => {
        btnResync.classList.remove('syncing');
        btnResync.disabled = false;
      }, 1000);
    }
  });
}

// Auto re-listen: near the end of the song, or every 2 minutes when the length is unknown
let isAutoRelistenOn = localStorage.getItem('lyricwave_auto_relisten') === 'true';
function updateAutoRelistenUI(enabled) {
  isAutoRelistenOn = enabled;
  localStorage.setItem('lyricwave_auto_relisten', enabled.toString());
  mic.setAutoRelisten(enabled);

  if (autoRelistenLabel) autoRelistenLabel.textContent = enabled ? 'On' : 'Off';
  if (autoRelistenDot) {
    autoRelistenDot.classList.toggle('paused', !enabled);
  }
  if (btnToggleAutoRelisten) {
    btnToggleAutoRelisten.classList.toggle('active', enabled);
  }
}
updateAutoRelistenUI(isAutoRelistenOn);

if (btnToggleAutoRelisten) {
  btnToggleAutoRelisten.addEventListener('click', () => {
    updateAutoRelistenUI(!isAutoRelistenOn);
    showAlert(isAutoRelistenOn ? 'LyricWave will listen again to follow song changes.' : 'Auto re-listen is off.', 'info');
  });
}

// Dismiss manual tap hint banner
if (btnDismissTapBanner) {
  btnDismissTapBanner.addEventListener('click', () => {
    if (tapLineBanner) tapLineBanner.classList.add('hidden');
    if (isSilentTrack()) safeSet(STORAGE_TIP_KEY, 'true');
  });
}

// =====================================================================
// Input Source 2: Search (iTunes & LRCLIB)
// =====================================================================

const searchSource = new SearchSource({
  onError: (errMsg) => {
    showAlert(errMsg, 'warning');
  },
  // Free music queue: move on when a song ends or its audio can't be played
  onEnded: ({ failed, track }) => {
    if (!track || !playQueue.isCurrent(track.id)) return;
    if (!playQueue.hasNext) {
      if (!failed) showAlert('That was the last song in the queue.', 'info');
      return;
    }
    playQueueItem(playQueue.next());
  }
});

const SEARCH_PROMPT_HTML = `
  <div class="search-prompt">
    <span class="search-prompt-icon" aria-hidden="true">${icon('search', 'lg')}</span>
    <p>Search for a song to see its lyrics.</p>
  </div>
`;

function getSearchRecent() {
  try {
    const list = JSON.parse(safeGet(STORAGE_SEARCH_RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter((q) => typeof q === 'string').slice(0, 8) : [];
  } catch { return []; }
}

/** Remember a search once it led to a song, so half-typed words never land in the list. */
function rememberSearch(query) {
  const q = String(query || '').trim().slice(0, 80);
  if (!q) return;
  const list = [q, ...getSearchRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  safeSet(STORAGE_SEARCH_RECENT_KEY, JSON.stringify(list));
}

function renderSearchRecent() {
  const list = getSearchRecent();
  const box = document.getElementById('searchRecent');
  box?.classList.toggle('hidden', list.length === 0 || Boolean(searchInput.value.trim()));
  document.getElementById('searchRecentChips')?.replaceChildren(...list.map((q) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = q;
    chip.addEventListener('click', () => {
      searchInput.value = q;
      runSearch(q, 0);
    });
    return chip;
  }));
}

document.getElementById('btnClearSearchRecent')?.addEventListener('click', () => {
  try { localStorage.removeItem(STORAGE_SEARCH_RECENT_KEY); } catch {}
  renderSearchRecent();
});

function runSearch(query, delayMs = 350) {
  btnClearSearch.classList.toggle('hidden', !query);
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  const requestId = ++searchRequestSeq; // also drops any results still on their way
  renderSearchRecent();
  if (!query) {
    searchResults.innerHTML = SEARCH_PROMPT_HTML;
    return;
  }

  searchResults.innerHTML = `
    <div class="search-prompt" role="status">
      <div class="spinner" aria-hidden="true"></div>
      <p>Searching…</p>
    </div>
  `;
  searchDebounceTimer = setTimeout(async () => {
    try {
      const results = await searchTracks(query, 10, { country: storeCountry });
      if (requestId === searchRequestSeq) renderSearchResults(results);
    } catch (err) {
      if (requestId !== searchRequestSeq) return;
      searchResults.innerHTML = stateWithActionHtml(
        navigator.onLine ? 'Search isn’t working right now.' : 'You’re offline. Connect to search.',
        'btnRetrySearch', 'Try again', 'alert', undefined, 'refresh');
      document.getElementById('btnRetrySearch')?.addEventListener('click', () => runSearch(query, 0));
    }
  }, delayMs);
}

searchInput.addEventListener('input', () => runSearch(searchInput.value.trim()));
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && searchInput.value.trim()) runSearch(searchInput.value.trim(), 0);
});

btnClearSearch.addEventListener('click', () => {
  searchInput.value = '';
  runSearch('');
  searchInput.focus({ preventScroll: true });
});

function renderSearchResults(tracks) {
  if (!tracks || tracks.length === 0) {
    searchResults.innerHTML = `
      <div class="search-prompt">
        <p>No songs found. Check the spelling, or add the artist’s name.</p>
      </div>
    `;
    return;
  }

  searchResults.innerHTML = '';
  const fragment = document.createDocumentFragment();

  const missingArt = [];

  tracks.forEach((track) => {
    const item = document.createElement('div');
    item.className = 'search-item';
    const cleanArt = sanitizeUrl(track.albumArt);
    item.innerHTML = `
      ${mediaThumbHtml(cleanArt, 'chart', icon('music'), 48, 48)}
      <div class="search-item-info">
        <div class="search-item-title">${escapeHtml(track.title)}</div>
        <div class="search-item-artist">${escapeHtml(track.artist)}</div>
        <div class="search-item-meta">${track.hasSynced || track.syncedLyrics ? '<span class="lyrics-badge lyrics-badge--sm synced">Synced</span> ' : ''}${escapeHtml([track.durationMs > 0 ? formatMs(track.durationMs) : '', String(track.album || '').replace(/ - (Single|EP)$/, '')].filter(Boolean).join(' • '))}</div>
      </div>
      <div class="search-item-action">
        <button class="btn-start-track" type="button" aria-label="Show lyrics for ${escapeHtml(track.title)} by ${escapeHtml(track.artist)}">
          ${IS_NATIVE_APP ? icon('file-text', 'sm') : '<span>Lyrics</span>'}
        </button>
      </div>
    `;
    wireMediaThumbs(item);
    if (!cleanArt) missingArt.push({ track, item });

    const startAction = () => {
      rememberSearch(searchInput.value);
      engine.connectSource(searchSource);
      searchSource.selectTrack(track, true);
    };

    item.addEventListener('click', (e) => {
      startAction();
    });

    const startBtn = item.querySelector('.btn-start-track');
    if (startBtn) {
      startBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        startAction();
      });
    }

    fragment.appendChild(item);
  });

  searchResults.appendChild(fragment);
  fillMissingArt(missingArt, searchRequestSeq);
}

/** Look up covers for the first few rows that came without one, one request at a time. */
async function fillMissingArt(rows, requestId) {
  for (const { track, item } of rows.slice(0, 4)) {
    const url = await findAlbumArt(track, { country: storeCountry });
    if (requestId !== searchRequestSeq) return;
    if (!url) continue;
    track.albumArt = url;
    const thumb = item.firstElementChild;
    if (!thumb) continue;
    thumb.outerHTML = mediaThumbHtml(url, 'chart', icon('music'), 48, 48);
    wireMediaThumbs(item);
  }
}

// =====================================================================
// Shared UI helpers: thumbnails, chip scrollers, tablist keyboard support
// =====================================================================

function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Plain <img> (recent songs / search results): drop it from layout if the image fails to load. */
function hideImageOnError(img) {
  if (!img) return;
  img.addEventListener('error', () => img.classList.add('hidden'), { once: true });
}

/**
 * Markup for a cover/photo thumbnail. The <img> is lazy + sized (no layout shift); the wrapper starts in
 * the loading state (shimmer) and gets .is-loaded / .is-error from wireMediaThumbs().
 * Without a usable URL it renders straight in the error state so the fallback glyph shows.
 */
function mediaThumbHtml(url, variant, fallbackGlyph, width, height) {
  const clean = sanitizeUrl(url);
  const cls = `media-thumb media-thumb--${variant}`;
  const fallback = `<span class="media-thumb-fallback" aria-hidden="true">${fallbackGlyph}</span>`;
  if (!clean) return `<div class="${cls} is-error" aria-hidden="true">${fallback}</div>`;
  return `<div class="${cls}" aria-hidden="true"><img src="${escapeHtml(clean)}" alt="" width="${width}" height="${height}" loading="lazy" decoding="async">${fallback}</div>`;
}

/** Attach load/error listeners that drive the .is-loaded / .is-error thumbnail states. */
function wireMediaThumbs(root) {
  if (!root) return;
  root.querySelectorAll('.media-thumb').forEach((thumb) => {
    const img = thumb.querySelector('img');
    if (!img || thumb.classList.contains('is-error')) return;
    const markLoaded = () => { thumb.classList.remove('is-error'); thumb.classList.add('is-loaded'); };
    const markError = () => { thumb.classList.remove('is-loaded'); thumb.classList.add('is-error'); };
    img.addEventListener('load', markLoaded, { once: true });
    img.addEventListener('error', markError, { once: true });
    if (img.complete) {
      if (img.naturalWidth > 0) markLoaded();
      else markError();
    }
  });
}

/** Single-select chip group: updates .active + aria-pressed and centres the chosen chip in its scroller. */
function activateChip(chips, chip) {
  chips.forEach((c) => {
    const on = c === chip;
    c.classList.toggle('active', on);
    c.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  try {
    chip.scrollIntoView({ inline: 'center', block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  } catch {
    chip.scrollIntoView();
  }
}

/** Horizontal chip rows: flag whether more chips are hidden past either edge (drives the edge-fade mask). */
function initChipScrollers() {
  document.querySelectorAll('.chip-scroller').forEach((scroller) => {
    const row = scroller.querySelector('.chip-row');
    if (!row) return;
    const update = () => {
      const maxScroll = row.scrollWidth - row.clientWidth;
      const hasStart = row.scrollLeft > 2;
      const hasEnd = maxScroll > 2 && row.scrollLeft < maxScroll - 2;
      [scroller, row].forEach((el) => {
        el.classList.toggle('has-more-start', hasStart);
        el.classList.toggle('has-more-end', hasEnd);
      });
    };
    row.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    // Panels start hidden (0 width); re-measure as soon as they become visible or fonts change sizes.
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(update).observe(row);
    update();
  });
}

/** Arrow / Home / End navigation for segmented controls and tab-like button groups. */
function enableTablistKeys(container) {
  if (!container) return;
  container.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(container.querySelectorAll('[role="tab"]')).filter((b) => !b.classList.contains('hidden'));
    const index = items.indexOf(document.activeElement);
    if (index < 0) return;
    e.preventDefault();
    let next = index;
    if (e.key === 'ArrowRight') next = (index + 1) % items.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else next = items.length - 1;
    items[next].focus();
    items[next].click();
  });
}

/** Loading / error / empty placeholders shared by the Discover lists. */
function loadingStateHtml(message) {
  return `
    <div class="charts-loading-state" role="status">
      <div class="spinner" aria-hidden="true"></div>
      <p>${escapeHtml(message)}</p>
    </div>
  `;
}

/** Empty / error state with one action button. `msgIcon` / `btnIcon` are optional sprite icon names. */
function stateWithActionHtml(message, buttonId, buttonLabel, role, msgIcon, btnIcon) {
  return `
    <div class="charts-empty-state"${role ? ` role="${role}"` : ''}>
      <p>${msgIcon ? `${icon(msgIcon, 'sm')} ` : ''}${escapeHtml(message)}</p>
      <button id="${buttonId}" class="btn btn-sm btn-ghost" type="button">${btnIcon ? `${icon(btnIcon, 'sm')} ` : ''}${escapeHtml(buttonLabel)}</button>
    </div>
  `;
}

// =====================================================================
// Charts (Apple's public charts for the chosen country)
// =====================================================================

const CHART_COUNTRIES = ['us', 'gb', 'in', 'ae', 'ar', 'au', 'br', 'ca', 'co', 'de', 'eg', 'es', 'fr', 'id', 'it', 'jp', 'lk',
  'mx', 'my', 'ng', 'nl', 'np', 'ph', 'pl', 'sa', 'se', 'sg', 'th', 'tr', 'ua', 'vn', 'za'];
const ITUNES_GENRES = {
  pop: '/genre=14', 'hip-hop': '/genre=18', 'r&b': '/genre=15', rock: '/genre=21', latin: '/genre=12', country: '/genre=6'
};
const CHART_FRESH_MS = 15 * 60 * 1000;

/** Chosen country, else the one in the browser's language ("en-GB" -> gb), else US. */
function defaultCountry() {
  const saved = safeGet(STORAGE_COUNTRY_KEY);
  if (CHART_COUNTRIES.includes(saved)) return saved;
  for (const l of navigator.languages || []) {
    const region = String(l).split('-').pop().toLowerCase();
    if (l.includes('-') && CHART_COUNTRIES.includes(region)) return region;
  }
  return 'us';
}

let storeCountry = defaultCountry();
let currentChartGenre = 'all';
let chartRequestSeq = 0;
const chartCache = new Map(); // "country|genre" -> { songs, provider, at }

function countryName(code) {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()); } catch { return code.toUpperCase(); }
}

/** iTunes best sellers, straight from Apple's feed. */
async function fetchStoreChart(country, genre) {
  const res = await fetch(`https://itunes.apple.com/${country}/rss/topsongs/limit=25${ITUNES_GENRES[genre] || ''}/json`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const feed = (await res.json())?.feed?.entry || [];
  const entries = Array.isArray(feed) ? feed : [feed];
  return entries.map((entry, index) => {
    const images = entry?.['im:image'] || [];
    const art = images.at(-1)?.label || '';
    const links = [].concat(entry?.link || []);
    const preview = links.map((l) => l?.attributes || {}).find((a) => a['im:assetType'] === 'preview' || a.rel === 'enclosure');
    return {
      rank: index + 1,
      id: `chart_${entry?.id?.attributes?.['im:id'] || `${country}_${genre}_${index + 1}`}`,
      title: entry?.['im:name']?.label || 'Unknown Track',
      artist: entry?.['im:artist']?.label || 'Unknown Artist',
      album: entry?.['im:collection']?.['im:name']?.label || '',
      albumArt: art.replace('170x170bb', '600x600bb'),
      previewUrl: preview?.href || null,
      durationMs: 30000,
      genre: 'Hot',
      source: 'chart'
    };
  });
}

/** Our own API: Apple Music's most-played list, which browsers can't read directly. */
async function fetchApiChart(country, genre) {
  const res = await fetch(`${CONFIG.API_BASE_URL || ''}/api/charts?${new URLSearchParams({ limit: '25', genre, country, v: '4' })}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchChart(country, genre) {
  const store = async () => ({ songs: await fetchStoreChart(country, genre), provider: 'itunes' });
  const api = async () => {
    const data = await fetchApiChart(country, genre);
    return { songs: data.songs || [], provider: data.provider || 'itunes' };
  };
  let failure = null;
  for (const load of genre === 'all' ? [api, store] : [store, api]) {
    try {
      const chart = await load();
      if (chart.songs.length) return chart;
    } catch (err) { failure = err; }
  }
  if (failure) throw failure;
  return { songs: [], provider: 'itunes' };
}

function showChart(chart) {
  if (chartsSubtitle) {
    chartsSubtitle.textContent = chart.provider === 'apple-music'
      ? `Most played on Apple Music in ${countryName(storeCountry)}`
      : `Best sellers on iTunes in ${countryName(storeCountry)}`;
  }
  renderCharts(chart.songs);
}

async function loadCharts(genre = currentChartGenre, forceRefresh = false) {
  if (!chartsListContainer) return;
  currentChartGenre = genre;
  const country = storeCountry;
  const key = `${country}|${genre}`;
  const requestId = ++chartRequestSeq; // a newer choice always wins over an older, slower load
  const settle = () => {
    chartsListContainer.removeAttribute('aria-busy');
    btnRefreshCharts?.classList.remove('loading');
  };

  const cached = chartCache.get(key);
  if (cached && !forceRefresh && Date.now() - cached.at < CHART_FRESH_MS) {
    settle();
    showChart(cached);
    return;
  }

  btnRefreshCharts?.classList.add('loading');
  chartsListContainer.setAttribute('aria-busy', 'true');
  chartsListContainer.innerHTML = loadingStateHtml('Loading charts…');
  try {
    const chart = await fetchChart(country, genre);
    if (chart.songs.length) chartCache.set(key, { ...chart, at: Date.now() });
    if (requestId === chartRequestSeq) showChart(chart);
  } catch (err) {
    console.warn('Charts load error:', err);
    if (requestId !== chartRequestSeq) return;
    chartsListContainer.innerHTML = stateWithActionHtml('Charts can’t be loaded right now.', 'btnRetryCharts', 'Try again', 'alert', 'alert', 'refresh');
    document.getElementById('btnRetryCharts')?.addEventListener('click', () => loadCharts(genre, true));
  } finally {
    if (requestId === chartRequestSeq) settle();
  }
}

if (chartCountrySelect) {
  chartCountrySelect.replaceChildren(...CHART_COUNTRIES
    .map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ code, name }) => new Option(name, code)));
  chartCountrySelect.value = storeCountry;
  chartCountrySelect.addEventListener('change', () => {
    storeCountry = chartCountrySelect.value;
    safeSet(STORAGE_COUNTRY_KEY, storeCountry);
    loadCharts(currentChartGenre);
  });
}

function renderCharts(songs) {
  if (!chartsListContainer) return;

  if (!songs || songs.length === 0) {
    const filtered = currentChartGenre !== 'all';
    chartsListContainer.innerHTML = stateWithActionHtml(
      filtered ? 'No chart for this genre in this country.' : 'No chart for this country right now.',
      'btnChartsEmptyAction',
      filtered ? 'Show all genres' : 'Refresh',
      undefined,
      undefined,
      filtered ? undefined : 'refresh'
    );
    document.getElementById('btnChartsEmptyAction')?.addEventListener('click', () => {
      if (filtered) {
        const allChip = Array.from(genrePills).find((c) => (c.dataset.genre || 'all') === 'all');
        if (allChip) activateChip(genrePills, allChip);
        loadCharts('all');
      } else {
        loadCharts(currentChartGenre, true);
      }
    });
    return;
  }

  chartsListContainer.innerHTML = '';
  const fragment = document.createDocumentFragment();

  songs.forEach((song, idx) => {
    const card = document.createElement('div');
    const rank = song.rank || (idx + 1);
    card.className = `chart-song-card rank-${rank <= 3 ? rank : 'other'}`;

    card.innerHTML = `
      <div class="chart-rank-number">${rank}</div>
      ${mediaThumbHtml(song.albumArt, 'chart', icon('music'), 48, 48)}
      <div class="chart-song-meta">
        <div class="chart-song-title" title="${escapeHtml(song.title)}">${escapeHtml(song.title)}</div>
        <div class="chart-song-artist" title="${escapeHtml(song.artist)}">${escapeHtml(song.artist)}</div>
      </div>
      <div class="chart-song-action">
        <button class="btn-chart-play btn-chart-play--icon" type="button" aria-label="Show lyrics for number ${rank}: ${escapeHtml(song.title)} by ${escapeHtml(song.artist)}">
          ${icon('file-text', 'sm')}
          <span class="btn-label">Lyrics</span>
        </button>
      </div>
    `;
    wireMediaThumbs(card);

    const startChartPlayback = () => {
      engine.connectSource(searchSource);
      searchSource.selectTrack({
        id: song.id || `chart_${song.appleId || idx}`,
        title: song.title,
        artist: song.artist,
        album: song.album || '',
        albumArt: song.albumArt || '',
        previewUrl: song.previewUrl || null,
        durationMs: song.durationMs || 30000,
        // Chart feeds only carry the 30s preview length; the real length comes from LRCLIB.
        durationEstimated: true,
        source: 'chart'
      }, true);
    };

    // Pointer users can tap anywhere on the row; keyboard / screen-reader users use the Play button
    // (one tab stop per row, no nested interactive controls).
    card.addEventListener('click', startChartPlayback);

    const playBtn = card.querySelector('.btn-chart-play');
    if (playBtn) {
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        startChartPlayback();
      });
    }

    fragment.appendChild(card);
  });

  chartsListContainer.appendChild(fragment);
}

// Genre filter pills click listener
if (genrePills && genrePills.length > 0) {
  genrePills.forEach((pill) => {
    pill.addEventListener('click', () => {
      activateChip(genrePills, pill);
      const genre = pill.dataset.genre || 'all';
      loadCharts(genre);
    });
  });
}

// Refresh button listener
if (btnRefreshCharts) {
  btnRefreshCharts.addEventListener('click', () => {
    loadCharts(currentChartGenre, true);
  });
}

// =====================================================================
// Input Source 3: Last.fm Live Scrobble (Approximate Mode)
// =====================================================================

const lastfm = new LastFmSource({
  apiKey: CONFIG.LASTFM_API_KEY || undefined,
  pollInterval: 4000,
  onError: (errMsg) => {
    lastfmStatusInfo.classList.remove('hidden');
    lastfmStatusMsg.textContent = errMsg;
    showAlert(errMsg, 'warning');
  }
});

btnConnectLastfm.addEventListener('click', () => {
  const user = lastfmUserInput.value.trim();
  if (!user) {
    showAlert('Please enter your Last.fm username.', 'warning');
    return;
  }
  try {
    lastfm.setUsername(user);
    engine.connectSource(lastfm);
    lastfmStatusInfo.classList.remove('hidden');
    lastfmStatusMsg.textContent = `Following @${user}. Play something and it shows up here.`;
  } catch (err) {
    showAlert(err.message, 'warning');
  }
});

if (btnDisconnectLastfm) {
  btnDisconnectLastfm.addEventListener('click', () => {
    lastfm.stop();
    lastfmStatusInfo.classList.add('hidden');
    showAlert('Disconnected from Last.fm.', 'info');
  });
}

// Restore previous Last.fm username if stored
const savedLastFm = lastfm.getUsername();
if (savedLastFm) {
  lastfmUserInput.value = savedLastFm;
}

// =====================================================================
// Input Source 5: Media sessions — Android app ("Phone") and desktop app ("This PC")
// Follows Spotify / YouTube Music / Apple Music etc. playing on this device.
// On desktop the OS media sessions are read by desktop/now-playing.cjs (Windows SMTC,
// macOS Spotify/Music, Linux MPRIS) through the same bridge contract.
// =====================================================================

const tabPhone = document.getElementById('tabPhone');
const phoneOnboarding = document.getElementById('phoneOnboarding');
const phoneStatusView = document.getElementById('phoneStatusView');
const phoneStatusTitle = document.getElementById('phoneStatusTitle');
const phoneStatusText = document.getElementById('phoneStatusText');
const phoneStatusDot = document.getElementById('phoneStatusDot');
const phoneRestrictedHint = document.getElementById('phoneRestrictedHint');
const PHONE_AVAILABLE = (IS_NATIVE_APP || IS_DESKTOP_APP) && PhoneMediaSource.isAvailable();
let phoneGrantRequested = false;

const phoneSource = new PhoneMediaSource({
  onStatus: (st) => updatePhoneStatus(st),
  onArtwork: (art) => {
    if (engine.track?.source !== 'phone' || engine.track.albumArt) return;
    setArtwork(art); // shown only; the library keeps web addresses, not pictures
    if (currentTheme === 'adaptive') applyAlbumAdaptivePalette(art);
  },
  onError: (msg) => showAlert(String(msg), 'warning')
});

function updatePhoneStatus(st = {}) {
  if (!phoneStatusTitle) return;
  if (st.active) {
    const app = st.appName || 'your music app';
    phoneStatusTitle.textContent = st.isPlaying ? `Following ${app}` : `${app} is paused`;
    phoneStatusText.textContent = `${st.title}${st.artist ? ' · ' + st.artist : ''}`;
    phoneStatusDot?.classList.toggle('paused', !st.isPlaying);
  } else {
    phoneStatusTitle.textContent = 'Waiting for music…';
    phoneStatusText.textContent = IS_DESKTOP_APP
      ? 'Play a song in Spotify, Apple Music, a browser or any media player.'
      : 'Play a song in any music app.';
    phoneStatusDot?.classList.add('paused');
  }
}

/** Show onboarding or status depending on access, and (dis)connect the source. */
function refreshPhonePanel() {
  if (!PHONE_AVAILABLE) return;
  const granted = phoneSource.hasAccess();
  phoneOnboarding?.classList.toggle('hidden', granted);
  phoneStatusView?.classList.toggle('hidden', !granted);
  if (granted) phoneRestrictedHint?.classList.add('hidden');
  if (activeTab !== 'phone') return;
  if (granted && engine.currentSource !== phoneSource) {
    engine.connectSource(phoneSource);
  } else if (!granted && engine.currentSource === phoneSource) {
    engine.connectSource(null);
  }
}

/** Desktop wording for the shared Phone panel: no Android permission involved. */
function adaptPhonePanelForDesktop() {
  const label = tabPhone?.querySelector('.tab-label');
  if (label) label.textContent = 'This PC';
  tabPhone?.querySelector('use')?.setAttribute('href', '#i-monitor');
  document.getElementById('panelPhone')?.setAttribute('aria-label', 'Music playing on this computer');
  const desc = phoneOnboarding?.querySelector('.lastfm-desc');
  if (desc) {
    desc.textContent = window.LyricWaveDesktop?.platform === 'linux'
      ? 'LyricWave follows desktop players through MPRIS. Install "playerctl" (e.g. sudo apt install playerctl), then come back to this tab.'
      : 'LyricWave could not read the media sessions of this computer.';
  }
  phoneOnboarding?.querySelector('.bullet-list')?.classList.add('hidden');
  document.getElementById('btnPhoneGrant')?.classList.add('hidden');
  const hint = phoneStatusView?.querySelector('.lastfm-desc');
  if (hint) {
    hint.textContent = 'Follows Spotify, Apple Music, YouTube or any player that shows up in your system media controls, with its exact position. Nothing is recorded.';
  }
}

if (PHONE_AVAILABLE) {
  tabPhone?.classList.remove('hidden');
  if (IS_DESKTOP_APP) {
    btnSubSpotify?.closest('.segmented')?.classList.add('hidden');
    adaptPhonePanelForDesktop();
    // The first snapshot arrives asynchronously from the main process; re-check access then.
    setTimeout(refreshPhonePanel, 1500);
  }

  document.getElementById('btnPhoneGrant')?.addEventListener('click', () => {
    phoneGrantRequested = true;
    phoneSource.openAccessSettings();
  });
  document.getElementById('btnPhoneUseMic')?.addEventListener('click', () => {
    document.getElementById('tabMic')?.click();
  });

  // Coming back from Android settings: pick up a newly granted (or revoked) permission.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (phoneGrantRequested && !phoneSource.hasAccess()) {
      // Sideloaded builds on Android 13+ may block the toggle as a "restricted setting".
      phoneRestrictedHint?.classList.remove('hidden');
    }
    if (phoneGrantRequested && phoneSource.hasAccess()) {
      phoneGrantRequested = false;
      showAlert('Notification access is on. Play a song in any music app.', 'success');
    }
    refreshPhonePanel();
  });
}

// =====================================================================
// Input Source 4: Spotify Live Tracking (Private Beta)
// =====================================================================

const spotifySource = new SpotifySource({
  pollInterval: 3000,
  onError: (err) => {
    if (err.message.includes('expired') || err.message.includes('authenticated')) {
      spotifySource.stop();
      logout();
      showSpotifyLoggedOut();
      showAlert('Spotify session expired. Please reconnect.', 'warning');
    }
  }
});

function showSpotifyLoggedIn(profile) {
  spotifyLoggedOut.classList.add('hidden');
  spotifyLoggedIn.classList.remove('hidden');

  const name = profile?.display_name || profile?.id || 'Spotify User';
  userName.textContent = name;

  if (profile?.images && profile.images.length > 0) {
    userAvatar.src = profile.images[0].url;
    userAvatar.classList.remove('hidden');
    avatarFallback.classList.add('hidden');
  } else {
    userAvatar.classList.add('hidden');
    avatarFallback.textContent = name.charAt(0).toUpperCase();
    avatarFallback.classList.remove('hidden');
  }

  // Connect spotifySource to the unified sync engine
  engine.connectSource(spotifySource);
}

function showSpotifyLoggedOut() {
  spotifySource.stop();
  spotifyLoggedIn.classList.add('hidden');
  spotifyLoggedOut.classList.remove('hidden');
}

btnLoginSpotify.addEventListener('click', async () => {
  try {
    btnLoginSpotify.disabled = true;
    btnLoginSpotify.innerHTML = '<div class="spinner"></div><span>Connecting...</span>';
    await initiateLogin();
    if (IS_NATIVE_APP) {
      // Login continues in a Custom Tab; if the user backs out, the button must work again.
      setTimeout(() => {
        btnLoginSpotify.disabled = false;
        btnLoginSpotify.innerHTML = '<span>Connect Spotify</span>';
      }, 1500);
    }
  } catch (err) {
    btnLoginSpotify.disabled = false;
    btnLoginSpotify.innerHTML = '<span>Connect Spotify</span>';
    showAlert(err.message, 'danger');
  }
});

btnLogoutSpotify.addEventListener('click', () => {
  spotifySource.stop();
  logout();
  showSpotifyLoggedOut();
});

// =====================================================================
// Navigation Tab Switching
// =====================================================================

// Sub-tab state for Connect panel ('lastfm' or 'spotify'). The removed 'apple' sub-tab (and any
// other stale value) falls back to Last.fm.
const storedConnectSubTab = localStorage.getItem('lyricwave_connect_subtab');
let activeConnectSubTab = storedConnectSubTab === 'spotify' ? 'spotify' : 'lastfm';
if (storedConnectSubTab !== null && storedConnectSubTab !== activeConnectSubTab) {
  localStorage.setItem('lyricwave_connect_subtab', activeConnectSubTab);
}

function switchConnectSubTab(subTab) {
  if (IS_DESKTOP_APP) subTab = 'lastfm'; // "This PC" follows Spotify there, without a login
  if (subTab !== 'spotify') subTab = 'lastfm';
  activeConnectSubTab = subTab;
  localStorage.setItem('lyricwave_connect_subtab', subTab);

  if (btnSubLastfm) {
    const isLastfm = subTab === 'lastfm';
    btnSubLastfm.classList.toggle('active', isLastfm);
    btnSubLastfm.setAttribute('aria-selected', isLastfm ? 'true' : 'false');
  }
  if (btnSubSpotify) {
    const isSpotify = subTab === 'spotify';
    btnSubSpotify.classList.toggle('active', isSpotify);
    btnSubSpotify.setAttribute('aria-selected', isSpotify ? 'true' : 'false');
  }

  if (subPanels.lastfm) subPanels.lastfm.classList.toggle('hidden', subTab !== 'lastfm');
  if (subPanels.spotify) subPanels.spotify.classList.toggle('hidden', subTab !== 'spotify');

  // Tear down opposite source
  if (subTab === 'lastfm') {
    if (spotifySource.isRunning) spotifySource.stop();
    if (lastfm.getUsername()) engine.connectSource(lastfm);
    engine.loadOffsetForSource('lastfm');
  } else if (subTab === 'spotify') {
    if (lastfm.isRunning) lastfm.stop();
    if (isAuthenticated()) engine.connectSource(spotifySource);
    engine.loadOffsetForSource('spotify');
  }
  updateOffsetUI();
}

if (btnSubLastfm) {
  btnSubLastfm.addEventListener('click', () => switchConnectSubTab('lastfm'));
}
if (btnSubSpotify) {
  btnSubSpotify.addEventListener('click', () => switchConnectSubTab('spotify'));
}

// Playlists of Free music songs (Library > Playlists, and the Add to playlist dialog)
const playlistStore = new PlaylistStore();
const libraryHelpers = { escapeHtml, icon, mediaThumbHtml, wireMediaThumbs };
const playlistPickerBackdrop = document.getElementById('playlistPickerBackdrop');
const playlistPicker = playlistPickerBackdrop ? new PlaylistPicker({
  backdrop: playlistPickerBackdrop,
  store: playlistStore,
  collector: libraryCollector,
  notify: (msg, type) => showAlert(msg, type),
  onChange: () => libraryView?.refresh(),
  onClose: () => {
    const back = playlistPickerReturnFocus;
    playlistPickerReturnFocus = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }
}) : null;
let playlistPickerReturnFocus = null;
playlistPickerBackdrop?.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') trapFocus(playlistPickerBackdrop, e);
});

libraryView = new LibraryView({
  container: document.getElementById('libraryListContainer'),
  filterInput: document.getElementById('libraryFilter'),
  modeChips: document.querySelectorAll('.library-mode-bar .chip'),
  countTag: document.getElementById('libraryCountTag'),
  collector: libraryCollector,
  helpers: { escapeHtml, icon, mediaThumbHtml, wireMediaThumbs },
  openverse: new OpenverseClient(),
  commercialToggle: document.getElementById('libraryCommercialOnly'),
  subtitle: document.getElementById('librarySubtitle'),
  notify: (msg, type) => showAlert(msg, type),
  playlists: new PlaylistsView({
    container: document.getElementById('libraryListContainer'),
    store: playlistStore,
    collector: libraryCollector,
    helpers: libraryHelpers,
    notify: (msg, type) => showAlert(msg, type),
    onPlay: (row, queue) => libraryView?.onPlay(row, queue)
  }),
  onAddToPlaylist: (item) => {
    playlistPickerReturnFocus = document.activeElement;
    playlistPicker?.open(item);
  },
  // Similar artists that aren't in the library open Search, pre-filled with their name
  onSearch: (query) => {
    document.getElementById('tabSearch')?.click();
    if (searchInput && query) {
      searchInput.value = query;
      runSearch(query, 0);
      searchInput.focus({ preventScroll: true });
    }
  },
  onPlay: (row, queue) => {
    engine.connectSource(searchSource);
    // Free music (saved row or search result): play the full openly licensed audio file, and
    // queue the rest of the list it was played from.
    if (row.openTrack && queue?.items?.length) {
      playQueueItem(playQueue.setItems(queue.items, queue.index, { label: queue.label }));
      return;
    }
    const open = row.openTrack ? playableOpenTrack(row) : null;
    if (open) {
      playQueue.clear();
      searchSource.selectTrack(open, true);
      return;
    }
    searchSource.selectTrack({
      id: `library_${row.id}`,
      title: row.title,
      artist: row.artist,
      album: row.album || '',
      albumArt: row.sourceArt || rowArtUrl(row),
      durationMs: row.durationSec > 0 ? row.durationSec * 1000 : 180000,
      durationEstimated: !(row.durationSec > 0),
      lrclibId: row.lrclibId || null,
      mbid: row.mbid || null,
      isrc: row.isrc || null,
      source: 'library'
    }, true);
  }
});

/** The welcome note belongs to the Listen tab, until it is closed or a song has been opened. */
function updateFirstRunHint() {
  firstRunHint?.classList.toggle('hidden', IS_NATIVE_APP || activeTab !== 'mic' || safeGet(STORAGE_FIRST_RUN_DISMISSED_KEY) === 'true');
}

/** Android shows a few more upcoming lines under the next one (see android-app.js). */
function setReelQueue(lines, from) {
  document.querySelectorAll('.reel-queue').forEach((el, i) => {
    el.textContent = currentTranslations[from + i] || lines[from + i]?.text || '';
  });
}

const NATIVE_TITLES = { phone: 'LyricWave', search: 'Search', charts: 'Charts', library: 'Library', mic: 'Identify', connect: 'Last.fm and Spotify' };

function activateTab(targetTab) {
  activeTab = targetTab;
  localStorage.setItem(STORAGE_LAST_SOURCE_KEY, targetTab);
  updateFirstRunHint();
  if (targetTab === 'library') libraryView?.show();
  else libraryView?.hide();

  // Android has no Listen or Connect tab: both are opened from other screens and sit under Now
  const shownTab = IS_NATIVE_APP && ['mic', 'connect'].includes(targetTab) ? 'phone' : targetTab;
  if (IS_NATIVE_APP) {
    document.documentElement.dataset.tab = targetTab;
    document.querySelector('.brand-title')?.replaceChildren(NATIVE_TITLES[targetTab] || 'LyricWave');
  }
  sourceTabs.forEach(t => {
    const isCurrent = t.dataset.tab === shownTab;
    t.classList.toggle('active', isCurrent);
    t.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
  });

  // While the stage is open the tab panels stay hidden underneath it; collapsing the stage shows them again.
  if (stageOpen) {
    Object.values(tabPanels).forEach((el) => el?.classList.add('hidden'));
  } else {
    Object.keys(tabPanels).forEach(key => {
      if (tabPanels[key]) {
        tabPanels[key].classList.toggle('hidden', key !== targetTab);
      }
    });
  }

  // Browsing (Listen / Search / Charts / Library) must not end the song shown in the mini player: the source that
  // owns the live track keeps running. Phone and Connect tabs deliberately hand over to their own source.
  const browsing = ['mic', 'search', 'charts', 'library'].includes(targetTab);
  const keepLive = Boolean(engine.track) && browsing;
  const liveOwner = keepLive ? engine.currentSource : null;

  // Tear down previous sources
  if (targetTab !== 'mic') {
    // Also cancels a pending upload and the auto re-listen timer.
    mic.stop();
  }
  if (targetTab !== 'connect' && targetTab !== 'spotify' && spotifySource.isRunning && liveOwner !== spotifySource) {
    spotifySource.stop();
  }
  if (targetTab !== 'connect' && targetTab !== 'lastfm' && lastfm.isRunning && liveOwner !== lastfm) {
    lastfm.stop();
  }
  if (targetTab !== 'search' && searchSource.isPlaying && liveOwner !== searchSource) {
    searchSource.stop();
  }
  if (targetTab !== 'phone' && phoneSource.isRunning && liveOwner !== phoneSource) {
    phoneSource.stop();
  }

  // Connect appropriate active source
  if (targetTab === 'phone') {
    engine.loadOffsetForSource('phone');
    updateOffsetUI();
    refreshPhonePanel();
  } else if (targetTab === 'connect') {
    if (panelConnect) panelConnect.classList.remove('hidden');
    switchConnectSubTab(activeConnectSubTab);
  } else if (targetTab === 'spotify') {
    // Legacy compatibility if tabSpotify is clicked directly
    if (isAuthenticated()) engine.connectSource(spotifySource);
    engine.loadOffsetForSource('spotify');
    updateOffsetUI();
  } else if (targetTab === 'lastfm') {
    // Legacy compatibility if tabLastfm is clicked directly
    if (lastfm.getUsername()) engine.connectSource(lastfm);
    engine.loadOffsetForSource('lastfm');
    updateOffsetUI();
  } else if (targetTab === 'search') {
    // Every "play" action connects searchSource itself, so a live track on another source is left alone.
    if (!keepLive) {
      engine.connectSource(searchSource);
      engine.loadOffsetForSource('search');
      updateOffsetUI();
    }
  } else if (targetTab === 'charts') {
    if (!keepLive) {
      engine.connectSource(searchSource);
      engine.loadOffsetForSource('search');
      updateOffsetUI();
    }
    loadCharts(currentChartGenre);
  } else if (targetTab === 'library') {
    if (!keepLive) {
      engine.connectSource(searchSource);
      engine.loadOffsetForSource('search');
      updateOffsetUI();
    }
  } else if (targetTab === 'mic') {
    if (!keepLive) {
      engine.connectSource(null);
      engine.loadOffsetForSource('mic');
      updateOffsetUI();
    }
  }
}

sourceTabs.forEach((tab) => {
  tab.addEventListener('click', () => activateTab(tab.dataset.tab));
});

document.querySelectorAll('.segmented[role="tablist"]').forEach(enableTablistKeys);

// "Listen again" (More sheet): collapse the stage, go to the Listen tab and start the microphone immediately.
function startListeningNow() {
  closeStage({ restoreFocus: false }); // also closes the sheet
  document.getElementById('tabMic')?.click();
  if (mic.isListening) return;
  if (!MicSource.hasConsent()) micConsentBackdrop?.classList.remove('hidden');
  else mic.start();
}
btnListenAgain?.addEventListener('click', () => {
  haptic('light');
  startListeningNow();
});

// Restore saved source tab on launch. In the Android app, first launch opens the Phone
// tab (follows the user's music app); the Phone tab never shows on the website.
if (activeTab === 'phone' && !PHONE_AVAILABLE) activeTab = 'mic';
if (activeTab === 'news') activeTab = 'charts'; // the News tab was removed
if (PHONE_AVAILABLE && (IS_NATIVE_APP || localStorage.getItem(STORAGE_LAST_SOURCE_KEY) === null)) activeTab = 'phone';
if (activeTab && activeTab !== 'mic') {
  const savedTabBtn = document.querySelector(`.source-tab[data-tab="${activeTab}"]`);
  if (savedTabBtn) {
    savedTabBtn.click();
  }
} else {
  engine.loadOffsetForSource('mic');
  updateOffsetUI();
}

// "Use Spotify Beta" buttons on coming soon panels
document.querySelectorAll('[data-switch-to="spotify"]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const connectTab = document.getElementById('tabConnect');
    if (connectTab) {
      connectTab.click();
      switchConnectSubTab('spotify');
    }
  });
});

// =====================================================================
// Shared Player Scrubber & Controls
// =====================================================================

btnPlayPause.addEventListener('click', () => {
  engine.togglePlay();
});

// Light haptic tick on every dock button (play/pause, seek, nudge, more)
document.querySelector('.control-dock')?.addEventListener('click', (e) => {
  if (e.target.closest('.dock-btn')) haptic('light');
});

btnSeekBack.addEventListener('click', () => {
  engine.seekBy(-5);
});

btnSeekForward.addEventListener('click', () => {
  engine.seekBy(5);
});

progressTrack.addEventListener('click', (e) => {
  const rect = progressTrack.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const ratio = Math.max(0, Math.min(1, clickX / rect.width));
  const targetMs = ratio * (engine.durationMs || engine.durationSec * 1000);
  engine.seekMs(targetMs);
});

progressTrack.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    engine.seekBy(-5);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    engine.seekBy(5);
  } else if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    engine.togglePlay();
  }
});

// =====================================================================
// Lyrics & OLED Reel Display Rendering
// =====================================================================

/** Lyrics status badge text with a sprite icon in front. */
function setLyricsStatus(iconName, text) {
  lyricsStatusText.innerHTML = `${icon(iconName, 'sm')} ${escapeHtml(text)}`;
}

/**
 * One line under the lyrics saying where they come from and what rights they carry (LRCLIB
 * community lyrics, or the user's own), with a button to add or edit the user's lyrics.
 */
function renderLyricsCredit(lyrics) {
  if (!lyricsCredit) return;
  const status = lyrics?.status;
  if (!engine.track || !status || status === 'loading') {
    lyricsCredit.classList.add('hidden');
    return;
  }
  const rights = lyrics.rights;
  if (lyricsCreditText) {
    lyricsCreditText.textContent = rights?.credit || '';
    if (rights?.link) {
      const a = document.createElement('a');
      a.href = rights.link;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'lyrics-credit-link';
      a.textContent = 'Open on Musixmatch';
      lyricsCreditText.append(' ', a);
    }
    lyricsCreditText.title = rights?.label ? `${rights.label}${rights.license && rights.license !== rights.label ? ` (${rights.license})` : ''}` : '';
  }
  if (btnLyricsCreditEdit) btnLyricsCreditEdit.textContent = rights?.source === 'user' ? 'Edit your lyrics' : 'Add your lyrics';
  lyricsCredit.classList.remove('hidden');
}

function renderLyricsState(lyrics) {
  renderLyricsCredit(lyrics);
  lineElements = [];
  reelWordElements = [];
  reelWordStates = [];
  lyricsContent.innerHTML = '';
  lyricsStatusBadge.className = 'lyrics-badge';
  tapLineBanner?.classList.add('hidden');
  btnToggleTranslation?.classList.toggle('hidden', !['synced', 'plain'].includes(lyrics?.status));
  btnToggleRomanize?.classList.toggle('hidden', !['synced', 'plain'].includes(lyrics?.status));

  if (!lyrics || lyrics.status === 'loading') {
    lyricsStatusText.textContent = 'Finding lyrics…';
    lyricsContent.innerHTML = `
      <div class="lyrics-skeleton-container" aria-label="Loading lyrics" role="status">
        <div class="skeleton-line" style="width: 78%;"></div>
        <div class="skeleton-line" style="width: 92%;"></div>
        <div class="skeleton-line" style="width: 65%;"></div>
        <div class="skeleton-line" style="width: 84%;"></div>
        <div class="skeleton-line" style="width: 70%;"></div>
      </div>
    `;
    reelLineText.innerHTML = '<span class="reel-placeholder-text">Finding lyrics…</span>';
    reelPrevLine.textContent = '';
    reelNextLine.textContent = '';
    setReelQueue([], 0);
    return;
  }

  if (lyrics.status === 'synced' && lyrics.syncedLines.length > 0) {
    lyricsStatusBadge.classList.add('synced');
    setLyricsStatus('check', 'Synced');

    updateTapBanner();

    const fragment = document.createDocumentFragment();
    lyrics.syncedLines.forEach((line, index) => {
      const el = document.createElement('div');
      el.className = 'lyric-line upcoming-line';
      el.id = `line-${index}`;
      paintLine(el, line.text || '♪', index);

      // Tapping a line performs non-destructive sync alignment (seeks playback without clearing state)
      el.addEventListener('click', () => {
        if (pickLoopLine(index)) return;
        // The line should light up right now, whatever timing nudge is set
        engine.seekMs(Math.max(0, line.timeMs - engine.getOffset()));
        if (tapLineBanner) tapLineBanner.classList.add('hidden');
      });

      fragment.appendChild(el);
      lineElements.push(el);
    });
    lyricsContent.appendChild(fragment);

    reelLineText.innerHTML = '<span class="reel-placeholder-text">♪</span>';
    reelPrevLine.textContent = '';
    reelNextLine.textContent = currentTranslations[0] || lyrics.syncedLines[0]?.text || '';
    setReelQueue(lyrics.syncedLines, 1);

  } else if (lyrics.status === 'plain' && lyrics.plainLyrics) {
    lyricsStatusBadge.classList.add('plain');
    setLyricsStatus('file-text', 'Not synced');
    lyricsContent.innerHTML = `<div class="plain-lyrics-wrap">${escapeHtml(lyrics.plainLyrics)}</div>`;
    reelLineText.innerHTML = '<span class="reel-placeholder-text">No timing for this song. Scroll to read.</span>';
    reelPrevLine.textContent = '';
    reelNextLine.textContent = '';
    setReelQueue([], 0);

  } else if (lyrics.status === 'instrumental') {
    lyricsStatusBadge.classList.add('instrumental');
    setLyricsStatus('music', 'Instrumental');
    lyricsContent.innerHTML = `
      <div class="lyrics-empty-state">
        <div class="lyrics-empty-icon">${icon('music', 'lg')}</div>
        <div class="lyrics-empty-msg">Instrumental</div>
        <p class="lyrics-empty-sub">This song has no words. Enjoy the music.</p>
      </div>
    `;
    reelLineText.innerHTML = '<span class="reel-placeholder-text">♪ Instrumental</span>';
    reelPrevLine.textContent = '';
    reelNextLine.textContent = '';
    setReelQueue([], 0);

  } else if (lyrics.status === 'error' || lyrics.status === 'quota') {
    lyricsStatusBadge.classList.add('plain');
    const isOffline = !navigator.onLine;
    const isQuota = lyrics.status === 'quota' || (lyrics.message && lyrics.message.includes('429'));
    if (isOffline) setLyricsStatus('wifi-off', 'Offline');
    else if (isQuota) setLyricsStatus('clock', 'Busy');
    else setLyricsStatus('alert', 'Not loaded');
    
    let errorTitle = 'Lyrics didn’t load';
    let errorDesc = escapeHtml(lyrics.message || 'Check your internet connection or try searching again.');
    if (isOffline) {
      errorTitle = 'You’re offline';
      errorDesc = 'Connect to the internet to load these lyrics.';
    } else if (isQuota) {
      errorTitle = 'The lyrics service is busy';
      errorDesc = 'Wait a few seconds, then try again.';
    }

    lyricsContent.innerHTML = `
      <div class="lyrics-empty-state">
        <div class="lyrics-empty-icon">${icon(isOffline ? 'wifi-off' : (isQuota ? 'clock' : 'alert'), 'lg')}</div>
        <div class="lyrics-empty-msg">${errorTitle}</div>
        <p class="lyrics-empty-sub">${errorDesc}</p>
        <div class="lyrics-empty-actions">
          <button id="btnRetryLyrics" class="btn btn-sm btn-spotify" type="button">
            ${icon('refresh', 'sm')} Try Again
          </button>
        </div>
      </div>
    `;
    const retryBtn = document.getElementById('btnRetryLyrics');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        if (engine.track) {
          engine.setTrack(engine.track, engine.isPlaying, true);
        }
      });
    }
    reelLineText.innerHTML = '<span class="reel-placeholder-text">Lyrics temporarily unavailable</span>';
    reelPrevLine.textContent = '';
    reelNextLine.textContent = '';
    setReelQueue([], 0);

  } else {
    lyricsStatusText.textContent = 'No lyrics';
    const t = engine.track || {};
    const songLabel = t.title ? `${t.title}${t.artist ? ' by ' + t.artist : ''}` : '';
    const fromMic = t.source === 'mic';
    lyricsContent.innerHTML = `
      <div class="lyrics-empty-state">
        <div class="lyrics-empty-icon">${icon('file-text', 'lg')}</div>
        <div class="lyrics-empty-msg">No lyrics for this song yet</div>
        ${songLabel ? `<p class="lyrics-empty-song">${escapeHtml(songLabel)}</p>` : ''}
        <p class="lyrics-empty-sub">${fromMic
          ? 'Wrong song? Listen again near the speaker. Right song? Search other versions below.'
          : forceChecked === t.id ? 'Checked again in LRCLIB, YouTube, NetEase and Lyrics.ovh. You can add the lyrics yourself.'
          : 'Force check looks in every source again, with looser rules.'}</p>
        <div class="lyrics-empty-actions">
          <button id="btnForceFromEmpty" class="btn btn-sm btn-spotify" type="button">${icon('refresh', 'sm')} Force check</button>
          <button id="btnSearchLyricsManual" class="btn btn-sm btn-ghost" type="button">${icon('search', 'sm')} Search other versions</button>
          <button id="btnAddLyricsFromEmpty" class="btn btn-sm btn-ghost" type="button">${icon('file-text', 'sm')} Add your lyrics</button>
          ${t.title ? `<a class="btn btn-sm btn-ghost" href="https://www.musixmatch.com/search?query=${encodeURIComponent(`${t.artist || ''} ${t.title}`.trim())}" target="_blank" rel="noopener">${icon('external-link', 'sm')} Look on Musixmatch</a>` : ''}
          ${fromMic ? `<button id="btnRelistenFromEmpty" class="btn btn-sm btn-ghost" type="button">${icon('mic', 'sm')} Listen again</button>` : ''}
        </div>
      </div>
    `;
    document.getElementById('btnForceFromEmpty')?.addEventListener('click', forceCheckLyrics);
    document.getElementById('btnAddLyricsFromEmpty')?.addEventListener('click', () => openUserLyrics());
    document.getElementById('btnSearchLyricsManual')?.addEventListener('click', () => {
      // Open Search pre-filled with the identified song and run it straight away.
      // The stage collapses to the mini player so the Search tab is actually visible.
      closeStage({ restoreFocus: false });
      const query = `${t.artist && t.artist !== 'Unknown Artist' ? t.artist + ' ' : ''}${cleanTitleForSearch(t.title || '')}`.trim();
      document.getElementById('tabSearch')?.click();
      if (searchInput && query) {
        searchInput.value = query;
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        searchInput.focus({ preventScroll: true });
      }
    });
    document.getElementById('btnRelistenFromEmpty')?.addEventListener('click', () => {
      btnListenAgain?.click();
    });
    reelLineText.innerHTML = t.title ? '<button id="btnForceFromReel" class="btn btn-sm btn-ghost reel-force" type="button">No lyrics yet · Force check</button>' : '<span class="reel-placeholder-text">♪</span>';
    document.getElementById('btnForceFromReel')?.addEventListener('click', (e) => { e.stopPropagation(); forceCheckLyrics(); });
    reelPrevLine.textContent = '';
    reelNextLine.textContent = '';
    setReelQueue([], 0);
  }
}

let forceChecked = '';
let forceBusy = false;
/** Looks for the song's lyrics in every source again, ignoring saved answers. */
async function forceCheckLyrics() {
  const id = engine.track?.id;
  if (!id || forceBusy) return;
  haptic('light');
  forceBusy = true;
  forceChecked = id;
  const before = engine.lyricsData;
  const had = ['synced', 'plain'].includes(before?.status);
  if (had) showAlert('Checking every lyrics source…', 'info');
  else {
    renderLyricsState({ status: 'loading' });
    lyricsStatusText.textContent = 'Checking every source…';
    reelLineText.innerHTML = '<span class="reel-placeholder-text">Checking every source…</span>';
  }
  try {
    await engine.reloadLyrics({ force: true });
    if (engine.track?.id !== id) return;
    const now = engine.lyricsData;
    if (now === before) showAlert('No other lyrics found, so these stay.', 'info');
    else if (now?.status === 'synced') showAlert('Found lyrics that follow the song.', 'success');
    else if (now?.status === 'plain') showAlert('Found the words, without timing. You can time them under More, Your lyrics.', 'success');
    else showAlert('No source has these lyrics yet.', 'warning');
  } finally {
    forceBusy = false;
  }
}
document.getElementById('btnForceLyrics')?.addEventListener('click', () => { closeMoreSheet(); forceCheckLyrics(); });

// --- Lyric translation --------------------------------------------------------
function setReelTranslation(text) {
  if (!reelLineTranslation) return;
  reelLineTranslation.textContent = text;
  reelLineTranslation.classList.toggle('hidden', !text);
}

/** Small text under a line: its translation when that is on, else the original of a romanized line. */
function subLine(original, index) {
  const meaning = currentMeanings[index] || '';
  const letters = currentTranslations[index] ? original : ''; // English letters on top, the original right under them
  if (meaning && !sameWords(meaning, original)) return letters ? `${letters}\n${meaning}` : meaning;
  return letters;
}

function paintLine(el, original, index) {
  el.textContent = currentTranslations[index] || original;
  const text = subLine(original, index);
  if (!text) return;
  const sub = document.createElement('span');
  sub.className = 'lyric-translation';
  if (currentMeanings[index]) sub.lang = meaningLang;
  sub.textContent = text;
  el.appendChild(sub);
}

/** Paint letter conversion in primary lyrics position and original lyrics in sub-line position */
function applyTranslations() {
  const lyrics = engine.lyricsData;
  if (!lyrics) return;

  if (lyrics.status === 'synced' && lyrics.syncedLines) {
    lineElements.forEach((el, i) => paintLine(el, lyrics.syncedLines[i]?.text || '♪', i));
  }

  const plainWrap = lyricsContent.querySelector('.plain-lyrics-wrap');
  if (plainWrap && lyrics.status === 'plain') {
    const original = String(lyrics.plainLyrics || '').split('\n');
    if (currentTranslations.some(Boolean) || currentMeanings.some(Boolean)) {
      plainWrap.innerHTML = original.map((line, i) => {
        const sub = subLine(line, i);
        return escapeHtml(currentTranslations[i] || line) + (sub ? `\n<span class="lyric-translation">${escapeHtml(sub)}</span>` : '');
      }).join('\n');
    } else {
      plainWrap.textContent = lyrics.plainLyrics;
    }
  }

  if (currentReelLineIndex >= 0 && lyrics.syncedLines && currentReelLineIndex < lyrics.syncedLines.length) {
    updateReelLine(currentReelLineIndex);
  } else if (lyrics.syncedLines) {
    reelNextLine.textContent = currentTranslations[0] || lyrics.syncedLines[0]?.text || '';
    setReelQueue(lyrics.syncedLines, 1);
  }
}

async function requestTranslations(lyrics) {
  const requestId = ++translateRequestId;
  translateAbort?.abort();
  translateAbort = null;
  currentTranslations = [];
  applyTranslations();
  shareLyricsWithPhone(lyrics);

  if (!isTranslateOn || !lyrics || (lyrics.status !== 'synced' && lyrics.status !== 'plain')) return;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  translateAbort = controller;
  try {
    const translated = await translateLyrics(lyrics, translateLang, { signal: controller?.signal });
    if (requestId !== translateRequestId || engine.lyricsData !== lyrics) return;
    currentTranslations = translated;
    // Nothing to convert in a song that is already in Latin letters
    btnToggleRomanize?.classList.toggle('hidden', isTranslateOn && !translated.some(Boolean));
    applyTranslations();
    if (translated.some(Boolean)) shareLyricsWithPhone(lyrics);
  } catch (err) {
    if (requestId !== translateRequestId || err?.name === 'AbortError') return;
    if (err instanceof TranslationQuotaError) {
      showAlert('Free translation limit reached for today. Lyrics stay in the original language.', 'warning');
    } else {
      console.warn('Lyric romanization failed:', err);
    }
  }
}

function updateRomanizeToggleUI() {
  if (!btnToggleRomanize) return;
  if (isTranslateOn) {
    btnToggleRomanize.classList.add('active');
    btnToggleRomanize.classList.remove('off');
    if (romToggleText) romToggleText.textContent = 'Romanized';
    btnToggleRomanize.setAttribute('aria-pressed', 'true');
  } else {
    btnToggleRomanize.classList.remove('active');
    btnToggleRomanize.classList.add('off');
    if (romToggleText) romToggleText.textContent = 'Romanize';
    btnToggleRomanize.setAttribute('aria-pressed', 'false');
  }
}

function setTranslateOn(enabled) {
  isTranslateOn = enabled;
  safeSet(STORAGE_TRANSLATE_KEY, enabled.toString());
  try { window.LyricWaveNative?.setRomanize?.(enabled); } catch {}
  if (settingTranslate) settingTranslate.checked = enabled;
  if (settingTranslateLang) settingTranslateLang.disabled = !enabled;
  updateRomanizeToggleUI();
  requestTranslations(engine.lyricsData);
}

function setTranslateLang(lang) {
  translateLang = lang;
  safeSet(STORAGE_TRANSLATE_LANG_KEY, lang);
  if (settingTranslateLang) settingTranslateLang.value = lang;
  requestTranslations(engine.lyricsData);
}

let lineEnterTimer = 0;

function updateReelLine(lineIndex) {
  const lyrics = engine.lyricsData;
  if (!lyrics || !lyrics.syncedLines) return;
  const lines = lyrics.syncedLines;

  currentReelLineIndex = lineIndex;

  if (lineIndex < 0 || lineIndex >= lines.length) {
    reelLineText.innerHTML = '<span class="reel-placeholder-text">♪</span>';
    reelPrevLine.textContent = '';
    reelNextLine.textContent = currentTranslations[0] || lines[0]?.text || '';
    setReelQueue(lines, 1);
    setReelTranslation('');
    reelWordElements = [];
    reelWordStates = [];
    reel.setActiveLine(null, -1);
    return;
  }

  const currentLine = lines[lineIndex];
  const nextLineTime = lines[lineIndex + 1]?.timeMs || 0;
  const converted = currentTranslations[lineIndex] || '';
  const mainDisplayText = converted || currentLine.text;
  const subDisplayText = subLine(currentLine.text, lineIndex);

  setReelTranslation(subDisplayText);

  // Subtle pulse animation on line box
  reelLineBox.classList.remove('line-pulse');
  // Trigger reflow to restart animation reliably
  void reelLineBox.offsetWidth;
  reelLineBox.classList.add('line-pulse');
  setTimeout(() => {
    reelLineBox.classList.remove('line-pulse');
  }, 220);
  // Smooth line change: the new line (and the faint previous / next lines) ease in instead of snapping.
  [reelLineText, reelPrevLine, reelNextLine].forEach((el) => el.classList.remove('line-enter'));
  void reelLineText.offsetWidth;
  [reelLineText, reelPrevLine, reelNextLine].forEach((el) => el.classList.add('line-enter'));
  clearTimeout(lineEnterTimer);
  lineEnterTimer = setTimeout(() => {
    [reelLineText, reelPrevLine, reelNextLine].forEach((el) => el.classList.remove('line-enter'));
  }, 420);

  const prevConverted = currentTranslations[lineIndex - 1] || lines[lineIndex - 1]?.text || '';
  const nextConverted = currentTranslations[lineIndex + 1] || lines[lineIndex + 1]?.text || '';
  reelPrevLine.textContent = prevConverted;
  reelNextLine.textContent = nextConverted;
  setReelQueue(lines, lineIndex + 2);

  reel.setActiveLine(currentLine, lineIndex, nextLineTime);
  miniLyrics?.update({ prev: prevConverted, line: mainDisplayText, next: nextConverted, sub: subDisplayText });

  // Construct word spans for word reveal
  const rawWords = mainDisplayText.trim().split(/\s+/).filter(Boolean);
  reelLineText.innerHTML = '';
  reelWordElements = [];
  reelWordStates = [];
  shownWordIdx = -2;
  shownWordProgress = -1;

  if (rawWords.length === 0) {
    reelLineText.innerHTML = '<span class="reel-placeholder-text">♪</span>';
    return;
  }

  const fragment = document.createDocumentFragment();
  // Kinetic style roles (lead / hero / box / accent / plain); only styled under data-anim="kinetic".
  const roles = kineticRoles(rawWords);
  rawWords.forEach((word, i) => {
    const span = document.createElement('span');
    span.className = 'reel-word';
    span.textContent = word;
    span.dataset.k = roles[i];
    span.style.setProperty('--i', i);
    fragment.appendChild(span);
    reelWordElements.push(span);
    reelWordStates.push(-1);
  });
  reelLineText.appendChild(fragment);
}

// =====================================================================
// Translation, sync hints, loop, favourite, floating window
// =====================================================================

async function requestMeanings(lyrics) {
  const requestId = ++meaningRequestId;
  meaningAbort?.abort();
  meaningAbort = null;
  if (currentMeanings.length) {
    currentMeanings = [];
    applyTranslations();
  }
  updateMeaningUI();
  if (!isMeaningOn || !lyrics || (lyrics.status !== 'synced' && lyrics.status !== 'plain')) return;

  meaningAbort = new AbortController();
  updateMeaningUI('busy');
  try {
    const lines = await translateMeaning(lyrics, meaningLang, { signal: meaningAbort.signal });
    if (requestId !== meaningRequestId || engine.lyricsData !== lyrics) return;
    currentMeanings = lines;
    applyTranslations();
    updateMeaningUI(lines.some(Boolean) ? '' : 'same');
  } catch (err) {
    if (requestId !== meaningRequestId || err?.name === 'AbortError') return;
    updateMeaningUI('failed');
    const code = err instanceof TranslationError ? err.code : '';
    showAlert({
      limit: 'The free translation limit for today is used up. It resets tomorrow.',
      network: 'The translation service can’t be reached. Try again in a moment.'
    }[code] || 'No translation for this song.', 'warning');
  }
}

function updateMeaningUI(state = '') {
  if (!btnToggleTranslation) return;
  const name = TRANSLATION_LANGUAGES.find(([code]) => code === meaningLang)?.[1] || '';
  btnToggleTranslation.classList.toggle('active', isMeaningOn);
  btnToggleTranslation.classList.toggle('off', !isMeaningOn);
  btnToggleTranslation.setAttribute('aria-pressed', isMeaningOn ? 'true' : 'false');
  if (translationToggleText) {
    translationToggleText.textContent = !isMeaningOn ? 'Translate'
      : state === 'busy' ? 'Translating…'
      : state === 'same' ? `Already ${name}`
      : state === 'failed' ? 'Not translated' : name;
  }
}

btnToggleTranslation?.addEventListener('click', () => {
  isMeaningOn = !isMeaningOn;
  safeSet(STORAGE_MEANING_KEY, String(isMeaningOn));
  requestMeanings(engine.lyricsData);
});

if (settingTranslationLang) {
  settingTranslationLang.replaceChildren(...TRANSLATION_LANGUAGES.map(([code, name]) => new Option(name, code)));
  settingTranslationLang.value = meaningLang;
  settingTranslationLang.addEventListener('change', () => {
    meaningLang = settingTranslationLang.value;
    safeSet(STORAGE_MEANING_LANG_KEY, meaningLang);
    requestMeanings(engine.lyricsData);
  });
}
updateMeaningUI();

/** Songs opened from Search, Charts or the Library have no sound of their own: only the lyrics run. */
function isSilentTrack() {
  return Boolean(engine.track) && engine.currentSource === searchSource && !engine.track.openTrack;
}

/** "Tap the line you hear" when the position isn't known, or a one-time tip for songs without sound. */
function updateTapBanner() {
  const t = engine.track;
  const silent = isSilentTrack();
  const show = Boolean(t) && (silent ? safeGet(STORAGE_TIP_KEY) !== 'true' : (t.hasOffset === false || t.isApproximate === true));
  tapLineBanner?.classList.toggle('hidden', !show);
  if (!show) return;
  if (tapLineText) {
    tapLineText.textContent = silent
      ? 'Play the song in your music app, then tap the line you hear.'
      : 'Tap the line you hear to sync the lyrics.';
  }
  tapLineLink?.classList.toggle('hidden', !silent);
}

function updateSongLinks(track) {
  const q = encodeURIComponent(`${track.artist || track.artists || ''} ${track.title}`.trim());
  const youTube = `https://www.youtube.com/results?search_query=${q}`;
  document.getElementById('linkYouTube')?.setAttribute('href', youTube);
  document.getElementById('linkSpotify')?.setAttribute('href', `https://open.spotify.com/search/${q}`);
  tapLineLink?.setAttribute('href', youTube);
}

/** During the intro, say when the first line comes instead of leaving an empty stage. */
function updateIntroCountdown(tick) {
  const lines = engine.lyricsData?.status === 'synced' ? engine.lyricsData.syncedLines : null;
  if (!lines?.length || tick.activeLineIndex >= 0) { shownIntro = ''; return; }
  const left = Math.ceil((lines[0].timeMs - tick.effectiveMs) / 1000);
  const text = left > 3 ? `Lyrics start in ${left}s` : '♪';
  if (text === shownIntro) return;
  shownIntro = text;
  const span = document.createElement('span');
  span.className = 'reel-placeholder-text';
  span.textContent = text;
  reelLineText.replaceChildren(span);
}

// --- Loop a part (songs whose clock LyricWave controls) ---

function paintLoop(message) {
  loopBanner?.classList.toggle('hidden', !loop);
  if (loopBannerText && message) loopBannerText.textContent = message;
  lineElements.forEach((el, i) => {
    el.classList.toggle('in-loop', Boolean(loop) && loop.start !== null && i >= loop.start && i <= (loop.end ?? loop.start));
  });
}

function startLoopPick() {
  if (engine.lyricsData?.status !== 'synced' || !lineElements.length) {
    showAlert('Repeat needs lyrics with timing.', 'info');
    return;
  }
  loop = { start: null, end: null };
  tapLineBanner?.classList.add('hidden');
  paintLoop('Tap the first line to repeat.');
  document.querySelector('.lyrics-card')?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

function stopLoop() {
  if (!loop) return;
  loop = null;
  paintLoop();
}

/** Handles a tapped line while picking. Returns true when the tap was used. */
function pickLoopLine(index) {
  if (!loop || loop.end !== null) return false;
  if (loop.start === null) {
    loop.start = index;
    paintLoop('Now tap the last line.');
    return true;
  }
  [loop.start, loop.end] = [Math.min(loop.start, index), Math.max(loop.start, index)];
  paintLoop(loop.start === loop.end ? 'Repeating 1 line' : `Repeating ${loop.end - loop.start + 1} lines`);
  engine.seekMs(loopStartMs());
  if (!engine.isPlaying) engine.togglePlay();
  return true;
}

function loopStartMs() {
  return Math.max(0, engine.lyricsData.syncedLines[loop.start].timeMs - engine.getOffset() - 600);
}

function keepLoop(tick) {
  if (!loop || loop.end === null || !tick.isPlaying) return;
  const lines = engine.lyricsData?.syncedLines;
  if (!lines?.[loop.end]) { stopLoop(); return; }
  const endMs = lines[loop.end + 1]?.timeMs ?? lines[loop.end].timeMs + 5000;
  const outside = tick.effectiveMs >= endMs || tick.positionMs < loopStartMs() - 1500
    || tick.positionMs > tick.durationMs - 150;
  if (outside) engine.seekMs(loopStartMs());
}

btnLoopPart?.addEventListener('click', () => {
  closeMoreSheet();
  startLoopPick();
});
document.getElementById('btnLoopStop')?.addEventListener('click', stopLoop);

// --- Favourite ---

function paintFavorite(on) {
  favoriteOn = on;
  btnFavorite?.classList.toggle('active', on);
  btnFavorite?.setAttribute('aria-pressed', on ? 'true' : 'false');
  btnFavorite?.setAttribute('aria-label', on ? 'Remove from favourites' : 'Add to favourites');
}

async function refreshFavorite() {
  const track = engine.track;
  const on = track ? await libraryCollector.isFavorite(track).catch(() => false) : false;
  if (engine.track === track) paintFavorite(on);
}

async function toggleFavorite() {
  const track = engine.track;
  if (!track) return;
  const want = !favoriteOn;
  paintFavorite(want);
  try {
    const on = await libraryCollector.setFavorite(track, want);
    if (engine.track === track) paintFavorite(on);
    showAlert(on ? 'Added to favourites.' : 'Removed from favourites.', 'info');
  } catch (err) {
    console.warn('Favourite failed:', err);
    if (engine.track === track) paintFavorite(!want);
    showAlert('That couldn’t be saved on this device.', 'warning');
  }
}
btnFavorite?.addEventListener('click', toggleFavorite);

// --- Floating lyrics window (Chrome and Edge on a computer) ---
if (IS_DESKTOP_APP) {
  // The desktop app shrinks its own window instead; preload.cjs sets body.is-mini-player
  const host = document.createElement('div');
  host.className = 'lw-mini-host';
  document.body.append(host);
  miniLyrics.mount(host);
  const label = btnMiniWindow?.querySelector('.sheet-row-label');
  if (label) label.textContent = 'Mini window';
  btnMiniWindow?.classList.remove('hidden');
  btnMiniWindow?.addEventListener('click', () => {
    closeMoreSheet({ restoreFocus: false });
    window.LyricWaveDesktop.toggleMiniPlayer();
  });
} else if (miniLyrics) {
  btnMiniWindow?.classList.remove('hidden');
  btnMiniWindow?.addEventListener('click', async () => {
    try {
      await miniLyrics.open();
      closeMoreSheet({ restoreFocus: false });
      miniLyrics.update({
        title: engine.track?.title || '', artist: engine.track?.artist || '', playing: engine.isPlaying
      });
      if (currentReelLineIndex >= 0) updateReelLine(currentReelLineIndex);
      // This page's own frame loop sleeps while another app or tab covers it; the small window's doesn't.
      const drive = () => {
        if (!miniLyrics.isOpen) return;
        if (document.hidden) engine.step();
        miniLyrics.win.requestAnimationFrame(drive);
      };
      miniLyrics.win.requestAnimationFrame(drive);
    } catch (err) {
      console.warn('Floating lyrics failed:', err);
      showAlert('The floating window couldn’t open.', 'warning');
    }
  });
}

// =====================================================================
// Latency Offset Controls
// =====================================================================

/** The floating window and lock screen show the same lyrics and timing as this page. */
try { window.LyricWaveNative?.setRomanize?.(isTranslateOn); } catch {}
/** The floating window and the notification show the same lines as this page. */
function shareLyricsWithPhone(lyrics) {
  const t = engine.track;
  if (!IS_NATIVE_APP || t?.source !== 'phone') return;
  const lrc = toLrc(lyrics, currentTranslations);
  if (!lrc) return;
  try {
    const raw = phoneSource?.lastTitle;
    if (raw && window.LyricWaveNative?.putPlayingLyrics) window.LyricWaveNative.putPlayingLyrics(raw, lrc);
    else window.LyricWaveNative?.putLyrics?.(t.title, t.artist === 'Unknown Artist' ? '' : t.artist, lrc);
  } catch {}
}

function updateOffsetUI() {
  const ms = engine.getOffset();
  if (IS_NATIVE_APP && engine.currentSource === phoneSource) {
    try { window.LyricWaveNative?.setLyricOffset?.(ms); } catch {}
  }
  const sec = (ms / 1000).toFixed(1);
  const sign = ms > 0 ? '+' : '';
  if (onStageOffsetLabel) onStageOffsetLabel.textContent = `${sign}${sec}s`;
}

function setOffset(newMs) {
  engine.setOffset(newMs);
  updateOffsetUI();
}

// On-stage live sync nudge controls
if (btnNudgeMinus) btnNudgeMinus.addEventListener('click', () => setOffset(engine.getOffset() - 100));
if (btnNudgePlus) btnNudgePlus.addEventListener('click', () => setOffset(engine.getOffset() + 100));
if (btnNudgeReset) btnNudgeReset.addEventListener('click', () => setOffset(0));

// =====================================================================
// Preferences & Settings Modal
// =====================================================================

/**
 * Album Adaptive Theme Color Extractor
 * Uses an in-memory canvas sampler to extract dominant colors and guarantee WCAG AA contrast
 */
let lastExtractedArtUrl = null;
let currentAdaptivePalette = null;

function getLuminance(r, g, b) {
  const [rs, gs, bs] = [r, g, b].map(c => {
    c = c / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function getContrastRatio(l1, l2) {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
}

function extractAdaptiveColors(imgElement) {
  return new Promise((resolve) => {
    if (!imgElement || !imgElement.src || imgElement.naturalWidth === 0) {
      resolve(null);
      return;
    }

    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const size = 32;
      canvas.width = size;
      canvas.height = size;
      ctx.drawImage(imgElement, 0, 0, size, size);

      const imgData = ctx.getImageData(0, 0, size, size).data;
      const colorCounts = new Map();

      // Sample pixels
      for (let i = 0; i < imgData.length; i += 16) {
        const r = imgData[i];
        const g = imgData[i + 1];
        const b = imgData[i + 2];
        const a = imgData[i + 3];
        if (a < 128) continue;

        // Quantize colors to buckets of 32
        const qr = Math.round(r / 32) * 32;
        const qg = Math.round(g / 32) * 32;
        const qb = Math.round(b / 32) * 32;
        const key = `${qr},${qg},${qb}`;
        colorCounts.set(key, (colorCounts.get(key) || 0) + 1);
      }

      // Sort by frequency
      const sorted = [...colorCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(entry => entry[0].split(',').map(Number));

      if (sorted.length === 0) {
        resolve(null);
        return;
      }

      const primary = sorted[0];
      const secondary = sorted.length > 1 ? sorted[1] : [primary[1], primary[2], primary[0]];
      const accent = sorted.length > 2 ? sorted[2] : [255 - primary[0], 255 - primary[1], 255 - primary[2]];

      resolve({
        accent: rgbToHex(accent[0], accent[1], accent[2]),
        wave1: rgbToHex(primary[0], primary[1], primary[2]),
        wave2: rgbToHex(secondary[0], secondary[1], secondary[2]),
        bgDark: rgbToHex(Math.min(30, primary[0] * 0.15), Math.min(30, primary[1] * 0.15), Math.min(40, primary[2] * 0.2)),
        rawPrimary: primary
      });
    } catch {
      resolve(null); // Canvas security or cross-origin fallback
    }
  });
}

async function applyAlbumAdaptivePalette(imgSrc) {
  if (currentTheme !== 'adaptive') return;

  if (!imgSrc) {
    // Fall back to Aurora when no art exists
    document.documentElement.style.removeProperty('--accent');
    document.documentElement.style.removeProperty('--accent-contrast');
    document.documentElement.style.removeProperty('--wave-1');
    document.documentElement.style.removeProperty('--wave-2');
    document.documentElement.style.removeProperty('--adaptive-gradient');
    document.documentElement.style.removeProperty('--lyric-active');
    if (stageArtBackdrop) {
      stageArtBackdrop.classList.add('hidden');
      stageArtBackdrop.style.backgroundImage = 'none';
    }
    return;
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = imgSrc;

  img.onload = async () => {
    const palette = await extractAdaptiveColors(img);
    if (!palette) return;
    currentAdaptivePalette = palette;

    const bgLum = getLuminance(15, 18, 28);
    // Contrast check for active line against dark background
    let lyricActiveColor = '#ffffff';
    const whiteLum = getLuminance(255, 255, 255);
    if (getContrastRatio(whiteLum, bgLum) < 4.5) {
      lyricActiveColor = '#ffffff';
    }

    document.documentElement.style.setProperty('--accent', palette.accent);
    document.documentElement.style.setProperty('--accent-contrast', '#050714');
    document.documentElement.style.setProperty('--wave-1', palette.wave1);
    document.documentElement.style.setProperty('--wave-2', palette.wave2);
    document.documentElement.style.setProperty('--lyric-active', lyricActiveColor);
    document.documentElement.style.setProperty(
      '--adaptive-gradient',
      `radial-gradient(ellipse 90% 65% at 50% 0%, ${palette.wave1}44, ${palette.wave2}22 60%, transparent 80%)`
    );

    // Apply subtle blurred cover art behind the stage for Album Adaptive theme
    if (stageArtBackdrop) {
      stageArtBackdrop.style.backgroundImage = `url("${imgSrc}")`;
      stageArtBackdrop.classList.remove('hidden');
    }

    // The adaptive palette may have shifted the background tokens: refresh the system bars.
    syncChromeColor();
  };
}

let systemColorVars = [];

function applyTheme(themeName) {
  if (!THEME_IDS.includes(themeName)) themeName = getDefaultTheme();
  currentTheme = themeName;
  const look = resolveTheme(themeName);
  document.documentElement.setAttribute('data-theme', look.base);
  safeSet(STORAGE_THEME_KEY, themeName);
  reel.setTheme(look.base);

  // Clear or apply adaptive properties
  if (themeName !== 'adaptive') {
    document.documentElement.style.removeProperty('--accent');
    document.documentElement.style.removeProperty('--accent-contrast');
    document.documentElement.style.removeProperty('--wave-1');
    document.documentElement.style.removeProperty('--wave-2');
    document.documentElement.style.removeProperty('--adaptive-gradient');
    document.documentElement.style.removeProperty('--lyric-active');
    if (stageArtBackdrop) {
      stageArtBackdrop.classList.add('hidden');
      stageArtBackdrop.style.backgroundImage = 'none';
    }
  } else {
    const currentTrack = engine?.track;
    if (currentTrack?.albumArt) {
      applyAlbumAdaptivePalette(currentTrack.albumArt);
    } else {
      applyAlbumAdaptivePalette(null);
    }
  }

  // Wallpaper colours (Material You); names set by an earlier theme are cleared first
  systemColorVars.forEach((name) => { if (!look.vars[name]) document.documentElement.style.removeProperty(name); });
  systemColorVars = Object.keys(look.vars);
  systemColorVars.forEach((name) => document.documentElement.style.setProperty(name, look.vars[name]));

  themePills.forEach((btn) => {
    const isActive = btn.dataset.theme === themeName;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
  });

  // Update theme swatch cards in settings
  if (themeCards && themeCards.length > 0) {
    themeCards.forEach((card) => {
      const isCardActive = card.dataset.themeCard === themeName;
      card.classList.toggle('active', isCardActive);
      card.setAttribute('aria-checked', isCardActive ? 'true' : 'false');
    });
  }

  // System bars / browser chrome follow the theme background (read after the new data-theme resolved).
  syncChromeColor();
}

function applyFontScale(percent) {
  currentFontScale = Math.max(50, Math.min(200, percent));
  localStorage.setItem(STORAGE_FONT_SCALE_KEY, currentFontScale.toString());
  document.documentElement.style.setProperty('--lyrics-font-scale', (currentFontScale / 100).toString());
  if (lblFontSize) lblFontSize.textContent = `${currentFontScale}%`;
  if (settingFontSize) settingFontSize.value = currentFontScale.toString();
}

function setWordMode(enabled) {
  isWordMode = enabled;
  localStorage.setItem(STORAGE_WORD_MODE_KEY, enabled.toString());
  reel.setWordByWordMode(enabled);
  btnToggleWordMode.classList.toggle('active', enabled);
  btnToggleWordMode.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  if (wordModeValue) wordModeValue.textContent = enabled ? 'On' : 'Off';
  if (settingWordMode) settingWordMode.checked = enabled;
  reelWordStates.fill(-1);
}

// --- Reel fullscreen
// The beat visuals and laser border only run while the reel is fullscreen. The Android app's WebView has
// no Fullscreen API support (requestFullscreen is refused or never settles), and iPhone Safari has none
// for elements, so there the reel covers the window with CSS instead ("pseudo-fullscreen", .is-pseudo-fs).
// It runs the same visuals and gets its own history entry, so Android Back leaves fullscreen first.

function isReelFullscreen() {
  return Boolean(document.fullscreenElement) || pseudoFullscreen;
}

function setPseudoFullscreen(on, { fromHistory = false, skipHistory = false } = {}) {
  if (pseudoFullscreen === on) return;
  pseudoFullscreen = on;
  reelContainer.classList.toggle('is-pseudo-fs', on);
  if (on) pushNav('fs');
  else if (!fromHistory && !skipHistory) unwindNav('fs');
  onReelFullscreenChange();
}

function clearFullscreenFallback() {
  if (fullscreenFallbackTimer) {
    clearTimeout(fullscreenFallbackTimer);
    fullscreenFallbackTimer = null;
  }
}

function toggleFullscreen() {
  clearFullscreenFallback();
  if (pseudoFullscreen) {
    setPseudoFullscreen(false);
    return;
  }
  if (document.fullscreenElement) {
    try {
      const ex = document.exitFullscreen
        ? document.exitFullscreen()
        : (document.webkitExitFullscreen ? document.webkitExitFullscreen() : null);
      ex?.catch?.(() => {});
    } catch {}
    return;
  }
  if (!stageOpen) return; // the reel is only on screen while the stage is open

  const request = reelContainer.requestFullscreen || reelContainer.webkitRequestFullscreen;
  if (IS_NATIVE_APP || !request || document.fullscreenEnabled === false) {
    setPseudoFullscreen(true);
    return;
  }
  const fallback = () => {
    clearFullscreenFallback();
    if (stageOpen && !isReelFullscreen()) setPseudoFullscreen(true);
  };
  try {
    const req = request.call(reelContainer);
    req?.catch?.(fallback);
    // Some browsers neither enter fullscreen nor reject the request: don't leave the tap doing nothing.
    fullscreenFallbackTimer = setTimeout(fallback, FULLSCREEN_SETTLE_MS);
  } catch {
    fallback();
  }
}

function trapFocus(modalElement, event) {
  if (event.key !== 'Tab') return;
  const focusables = modalElement.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
  if (!focusables || focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  if (event.shiftKey) {
    if (document.activeElement === first) {
      event.preventDefault();
      last.focus();
    }
  } else {
    if (document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}

let settingsOpener = null;

let settingsCloseTimer = null;

function openSettings() {
  settingsOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  clearTimeout(settingsCloseTimer);
  settingsBackdrop.classList.remove('hidden', 'is-closing');
  settingsBackdrop.setAttribute('aria-hidden', 'false');
  btnOpenSettings?.setAttribute('aria-expanded', 'true');
  syncDrawerNav();
  // Focus the close button or first actionable element
  setTimeout(() => {
    btnCloseSettings?.focus();
  }, 50);
}

function closeSettings() {
  if (settingsBackdrop.classList.contains('hidden')) return;
  btnOpenSettings?.setAttribute('aria-expanded', 'false');
  settingsBackdrop.setAttribute('aria-hidden', 'true');
  // Slide the sidebar out, then hide it (instant with reduced motion).
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  settingsBackdrop.classList.add('is-closing');
  settingsDialog.style.transform = '';
  clearTimeout(settingsCloseTimer);
  settingsCloseTimer = setTimeout(() => {
    settingsBackdrop.classList.add('hidden');
    settingsBackdrop.classList.remove('is-closing');
  }, reduce ? 0 : 200);
  // Return focus to whatever opened the dialog; the header gear when that is gone (or inert behind the stage).
  const opener = settingsOpener;
  settingsOpener = null;
  const usable = opener && opener.isConnected && opener.offsetParent !== null && !opener.closest('[inert]');
  if (usable) opener.focus();
  else if (stageOpen) btnMoreSheet?.focus({ preventScroll: true });
  else btnOpenSettings?.focus();
}

btnOpenSettings.addEventListener('click', openSettings);
btnCloseSettings.addEventListener('click', closeSettings);
btnDoneSettings.addEventListener('click', closeSettings);

settingsBackdrop.addEventListener('click', (e) => {
  if (e.target === settingsBackdrop) closeSettings();
});

// Focus trap for the settings dialog (document-level so focus on <body> is caught too)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || settingsBackdrop.classList.contains('hidden')) return;
  if (!settingsDialog.contains(document.activeElement)) {
    e.preventDefault();
    btnCloseSettings?.focus();
    return;
  }
  trapFocus(settingsDialog, e);
});

// Shortcuts Cheat-sheet Modal Controls
function openShortcuts() {
  if (shortcutsBackdrop) {
    shortcutsBackdrop.classList.remove('hidden');
    shortcutsBackdrop.setAttribute('aria-hidden', 'false');
    btnCloseShortcuts?.focus();
  }
}

function closeShortcuts() {
  if (shortcutsBackdrop) {
    shortcutsBackdrop.classList.add('hidden');
    shortcutsBackdrop.setAttribute('aria-hidden', 'true');
    if (stageOpen) btnMoreSheet?.focus({ preventScroll: true });
  }
}

if (btnOpenShortcuts) btnOpenShortcuts.addEventListener('click', () => {
  closeMoreSheet({ restoreFocus: false });
  openShortcuts();
});
btnMoreOpenSettings?.addEventListener('click', () => {
  closeMoreSheet({ restoreFocus: false });
  openSettings();
});

document.getElementById('btnMoreTheme')?.addEventListener('click', () => {
  closeMoreSheet({ restoreFocus: false });
  openSettings();
  document.getElementById('lblThemePicker')?.scrollIntoView({ block: 'start' });
});
if (isDevMode()) document.getElementById('secAdvanced')?.classList.remove('hidden');

// Lyrics card maker: pick a few lines of the current song and export them as an image
const lyricCard = lyricCardBackdrop ? new LyricCardMaker({
  backdrop: lyricCardBackdrop,
  notify: (msg, type) => showAlert(msg, type),
  haptic,
  onClose: () => { if (stageOpen) btnMoreSheet?.focus({ preventScroll: true }); }
}) : null;

function openLyricCard() {
  if (!lyricCard) return;
  const positionMs = engine.track ? engine.getEffectivePositionMs() : NaN;
  lyricCard.open(engine.track, engine.lyricsData, positionMs);
}

btnMakeLyricCard?.addEventListener('click', () => {
  closeMoreSheet({ restoreFocus: false });
  openLyricCard();
});

// Your lyrics editor: save lyrics the user has rights to, then reload them for the song on screen
const userLyricsDialog = userLyricsBackdrop ? new UserLyricsDialog({
  backdrop: userLyricsBackdrop,
  store: userLyricsStore,
  notify: (msg, type) => showAlert(msg, type),
  onSaved: (track) => {
    if (engine.track && track && engine.track.id === track.id) engine.reloadLyrics();
  },
  onClose: () => { if (stageOpen) btnMoreSheet?.focus({ preventScroll: true }); },
  player: {
    positionMs: () => engine.getPositionMs(),
    isPlaying: () => engine.isPlaying,
    restart: () => {
      engine.seekMs(0);
      if (!engine.isPlaying) engine.togglePlay();
    },
    lyrics: () => engine.lyricsData
  }
}) : null;

function openUserLyrics() {
  if (!userLyricsDialog) return;
  userLyricsDialog.open(engine.track);
}

btnEditUserLyrics?.addEventListener('click', () => {
  closeMoreSheet({ restoreFocus: false });
  openUserLyrics();
});
btnLyricsCreditEdit?.addEventListener('click', () => openUserLyrics());
userLyricsBackdrop?.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') trapFocus(userLyricsBackdrop, e);
});

lyricCardBackdrop?.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') trapFocus(lyricCardBackdrop, e);
});
if (btnCloseShortcuts) btnCloseShortcuts.addEventListener('click', closeShortcuts);
if (btnDoneShortcuts) btnDoneShortcuts.addEventListener('click', closeShortcuts);
if (shortcutsBackdrop) {
  shortcutsBackdrop.addEventListener('click', (e) => {
    if (e.target === shortcutsBackdrop) closeShortcuts();
  });
}

// Sidebar navigation: jump to a source tab.
function syncDrawerNav() {
  document.querySelectorAll('.drawer-nav-item[data-drawer-tab]').forEach((item) => {
    const tab = document.querySelector(`.source-tab[data-tab="${item.dataset.drawerTab}"]`);
    const visible = Boolean(tab && !tab.classList.contains('hidden'));
    item.classList.toggle('hidden', !visible);
    item.classList.toggle('active', item.dataset.drawerTab === activeTab);
    item.setAttribute('aria-current', item.dataset.drawerTab === activeTab ? 'page' : 'false');
    const label = tab?.querySelector('.tab-label')?.textContent;
    const use = tab?.querySelector('use')?.getAttribute('href');
    if (label) item.querySelector('.drawer-nav-label').textContent = label;
    if (use) item.querySelector('use')?.setAttribute('href', use);
  });
}

document.getElementById('drawerNav')?.addEventListener('click', (e) => {
  const item = e.target.closest('.drawer-nav-item');
  if (!item) return;
  settingsOpener = null;
  closeSettings();
  if (item.dataset.drawerTab) {
    if (stageOpen) closeStage({ restoreFocus: false, userInitiated: true });
    document.querySelector(`.source-tab[data-tab="${item.dataset.drawerTab}"]`)?.click();
  }
});

// Swipe the sidebar back to the left to dismiss it (touch).
if (settingsDialog) {
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let tracking = false;

  settingsDialog.addEventListener('touchstart', (e) => {
    // Sliders, selects and horizontally scrolling rows own their horizontal drags.
    tracking = !e.target.closest('input, select, textarea, [data-no-drawer-swipe]');
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    dx = 0;
    if (tracking) settingsDialog.style.transition = 'none';
  }, { passive: true });

  settingsDialog.addEventListener('touchmove', (e) => {
    if (!tracking) return;
    const moveX = e.touches[0].clientX - startX;
    const moveY = e.touches[0].clientY - startY;
    // Vertical scrolling wins; only a mostly-horizontal leftward drag moves the drawer.
    if (Math.abs(moveY) > Math.abs(moveX) && dx === 0) {
      tracking = false;
      settingsDialog.style.transition = '';
      return;
    }
    dx = Math.min(0, moveX);
    settingsDialog.style.transform = dx ? `translateX(${dx}px)` : '';
  }, { passive: true });

  settingsDialog.addEventListener('touchend', () => {
    settingsDialog.style.transition = '';
    if (!tracking) return;
    tracking = false;
    const width = settingsDialog.offsetWidth || 320;
    if (dx < -Math.min(90, width * 0.3)) {
      closeSettings();
    } else {
      settingsDialog.style.transform = '';
    }
    dx = 0;
  });
}

const isShown = (el) => Boolean(el && !el.classList.contains('hidden'));

/**
 * True while a dialog or sheet covers the app. Global shortcuts (play, seek, sync, font size...)
 * stay off then, so keys typed in a dialog never act on the song behind it.
 * @param {{ ignoreSheet?: boolean }} [opts]
 */
function isOverlayOpen({ ignoreSheet = false } = {}) {
  return (!ignoreSheet && sheetOpen)
    || isShown(settingsBackdrop)
    || isShown(shortcutsBackdrop)
    || Boolean(lyricCard?.isOpen)
    || Boolean(userLyricsDialog?.isOpen)
    || Boolean(playlistPicker?.isOpen)
    || isShown(micConsentBackdrop);
}

/**
 * Shortcut that toggles one dialog: closes it when open; opens it from the app or the More sheet
 * (closing the sheet, like its buttons do); does nothing while a different dialog is up.
 */
function toggleDialogShortcut(isOpenNow, open, close) {
  if (isOpenNow) { close(); return; }
  if (isOverlayOpen({ ignoreSheet: true })) return;
  if (sheetOpen) closeMoreSheet({ restoreFocus: false });
  open();
}

// Desktop Keyboard Shortcuts & Navigation
window.addEventListener('keydown', (e) => {
  // If user is currently focused on an editable input/textarea/select, don't trigger global hotkeys
  const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
  const isInputActive = activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select' || document.activeElement?.isContentEditable;
  const plainKey = !e.ctrlKey && !e.metaKey && !e.altKey;

  // Escape closes the topmost layer: a dialog, then the More sheet, then fullscreen, then the stage.
  if (e.key === 'Escape') {
    if (isShown(settingsBackdrop)) {
      closeSettings();
    } else if (isShown(shortcutsBackdrop)) {
      closeShortcuts();
    } else if (lyricCard?.isOpen) {
      lyricCard.close();
    } else if (userLyricsDialog?.isOpen) {
      userLyricsDialog.close();
    } else if (playlistPicker?.isOpen) {
      playlistPicker.close();
    } else if (isShown(micConsentBackdrop)) {
      micConsentBackdrop.classList.add('hidden');
    } else if (sheetOpen) {
      closeMoreSheet();
    } else if (isReelFullscreen()) {
      toggleFullscreen();
    } else if (stageOpen) {
      closeStage({ userInitiated: true });
    } else {
      return;
    }
    e.preventDefault();
    return;
  }

  if (isInputActive) return;
  if (e.defaultPrevented) return; // a focused control (e.g. the seek slider) already handled this key

  // Dialog toggles: each closes its own dialog, and opens it unless a different dialog is up.
  // 'S': Settings
  if ((e.key === 's' || e.key === 'S') && plainKey) {
    e.preventDefault();
    toggleDialogShortcut(isShown(settingsBackdrop), openSettings, closeSettings);
    return;
  }

  // 'C': Lyrics card maker for the current song
  if ((e.key === 'c' || e.key === 'C') && plainKey) {
    e.preventDefault();
    toggleDialogShortcut(Boolean(lyricCard?.isOpen), openLyricCard, () => lyricCard?.close());
    return;
  }

  // '?' (Shift + '/'): keyboard shortcuts cheat-sheet
  if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
    e.preventDefault();
    toggleDialogShortcut(isShown(shortcutsBackdrop), openShortcuts, closeShortcuts);
    return;
  }

  // Everything below acts on the song, so it stays off while a dialog or the More sheet is open
  // (Space then keeps its native meaning: press the focused button).
  if (isOverlayOpen()) return;

  // 'Space': play / pause on the stage; otherwise toggle microphone listening (or play/pause a search track)
  if (e.code === 'Space' && plainKey) {
    // On the stage, real controls keep their native Space behaviour (except the collapse button, which has
    // focus right after the stage opens); elsewhere Space keeps meaning "listen" as before.
    if (stageOpen) {
      const control = e.target instanceof Element
        ? e.target.closest('button, a[href], [role="tab"], [role="radio"], [role="slider"], summary')
        : null;
      if (control && control !== btnStageCollapse) return;
    }
    e.preventDefault();
    if (stageOpen || searchSource.isPlaying) {
      haptic('light');
      engine.togglePlay();
    } else {
      btnMicListen?.click();
    }
    return;
  }

  // 'L': favourite the song on screen
  if ((e.key === 'l' || e.key === 'L') && plainKey && stageOpen) {
    e.preventDefault();
    toggleFavorite();
    return;
  }

  // 'F' or 'f': Fullscreen reel mode toggle
  if ((e.key === 'f' || e.key === 'F') && plainKey) {
    e.preventDefault();
    toggleFullscreen();
    return;
  }

  // '>' / '<': next / previous song in the Free music queue
  if ((e.key === '>' || e.key === '<') && !e.ctrlKey && !e.metaKey && !e.altKey && playQueue.active) {
    e.preventDefault();
    if (e.key === '>') playNextInQueue();
    else playPreviousInQueue();
    updateQueueControls();
    return;
  }

  // 'ArrowUp': Nudge sync offset later (+100ms)
  if (e.key === 'ArrowUp' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    setOffset(engine.getOffset() + 100);
    return;
  }

  // 'ArrowDown': Nudge sync offset earlier (-100ms)
  if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    setOffset(engine.getOffset() - 100);
    return;
  }

  // '[': Decrease lyrics font size by 10%
  if (e.key === '[' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    applyFontScale(Math.max(80, currentFontScale - 10));
    return;
  }

  // ']': Increase lyrics font size by 10%
  if (e.key === ']' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    applyFontScale(Math.min(140, currentFontScale + 10));
    return;
  }
});

// Fullscreen "Reel Mode": 3-second cursor auto-hide
function resetCursorIdleTimer() {
  document.body.classList.remove('cursor-idle');
  if (cursorIdleTimeout) clearTimeout(cursorIdleTimeout);
  if (isReelFullscreen()) {
    cursorIdleTimeout = setTimeout(() => {
      if (isReelFullscreen()) {
        document.body.classList.add('cursor-idle');
      }
    }, 3000);
  }
}

document.addEventListener('mousemove', resetCursorIdleTimer);
document.addEventListener('touchstart', resetCursorIdleTimer, { passive: true });

themePills.forEach((btn) => {
  btn.addEventListener('click', () => applyTheme(btn.dataset.theme));
});

btnToggleWordMode.addEventListener('click', () => {
  haptic('light');
  setWordMode(!isWordMode);
});
btnFullscreen.addEventListener('click', () => {
  closeMoreSheet({ restoreFocus: false });
  toggleFullscreen();
});
btnReelExitFs?.addEventListener('click', toggleFullscreen);

document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) clearFullscreenFallback();
  onReelFullscreenChange();
});

/** Run the chosen visualizer while the reel is fullscreen, and nothing otherwise. */
function syncVisualizer(isFs = isReelFullscreen()) {
  const v = findVisualizer(visualizerMode);
  beatVisuals?.setActive(isFs && v.lyric === 'own');
  if (isFs && v.lyric !== 'own') {
    reelContainer.dataset.visualizer = v.id;
    reelContainer.dataset.visualLyric = v.lyric;
    if (songVisuals.active?.id !== v.id) songVisuals.start(v.id);
  } else {
    songVisuals.start(null);
    delete reelContainer.dataset.visualLyric;
    delete reelContainer.dataset.visualizer;
  }
}
window.addEventListener('resize', () => songVisuals.resize());

// The faint previous / next lines on the stage are tappable too: "that's the line I hear now"
[[reelPrevLine, -1], [reelNextLine, 1]].forEach(([el, step]) => {
  el?.addEventListener('click', (e) => {
    const target = lineElements[engine.activeLineIndex + step];
    if (!target || (loop && loop.end === null)) return;
    e.stopPropagation();
    target.click();
  });
});

function onReelFullscreenChange() {
  const isFs = isReelFullscreen();
  document.body.classList.toggle('fullscreen-reel-mode', isFs);
  fsLabel.textContent = isFs ? 'Exit fullscreen' : 'Fullscreen';
  btnReelExitFs?.classList.toggle('hidden', !isFs);
  resetCursorIdleTimer();
  reel.resizeCanvas();
  if (!isFs) toggleVisualsStrip(false);
  syncVisualizer(isFs);
  syncAudioReactive();

  if (isFs || (engine && engine.isPlaying)) {
    requestWakeLock();
  } else {
    releaseWakeLock();
  }
}

// Theme swatch cards in preferences modal
if (themeCards && themeCards.length > 0) {
  themeCards.forEach((card) => {
    card.addEventListener('click', () => {
      const theme = card.dataset.themeCard;
      if (theme) {
        haptic('confirm');
        applyTheme(theme);
      }
    });
  });
}

if (settingFontSize) {
  settingFontSize.addEventListener('input', (e) => applyFontScale(parseInt(e.target.value, 10)));
}
if (settingTranslateLang) {
  settingTranslateLang.innerHTML = TRANSLATE_LANGUAGES
    .map(([code, name]) => `<option value="${code}">${name}</option>`).join('');
  settingTranslateLang.value = translateLang;
  settingTranslateLang.disabled = !isTranslateOn;
  settingTranslateLang.addEventListener('change', (e) => setTranslateLang(e.target.value));
}
if (settingTranslate) {
  settingTranslate.checked = isTranslateOn;
  settingTranslate.addEventListener('change', (e) => setTranslateOn(e.target.checked));
}
if (btnToggleRomanize) {
  btnToggleRomanize.addEventListener('click', () => setTranslateOn(!isTranslateOn));
}
updateRomanizeToggleUI();
if (settingWordMode) {
  settingWordMode.addEventListener('change', (e) => setWordMode(e.target.checked));
}
if (settingHaptics) {
  settingHaptics.checked = hapticsEnabled;
  settingHaptics.addEventListener('change', (e) => {
    hapticsEnabled = e.target.checked;
    safeSet(STORAGE_HAPTICS_KEY, hapticsEnabled ? 'true' : 'false');
    if (hapticsEnabled) haptic('confirm'); // let the user feel what they just turned on
  });
}
// Fullscreen visualizer: a picture picker in the More sheet and on the fullscreen reel, and a list in Settings.
const visualsStrip = document.getElementById('visualsStrip');
const btnVisuals = document.getElementById('btnVisuals');

function toggleVisualsStrip(open = visualsStrip.classList.contains('hidden')) {
  visualsStrip.classList.toggle('hidden', !open);
  btnVisuals?.setAttribute('aria-expanded', open ? 'true' : 'false');
  reelContainer.classList.toggle('picking-visual', open);
  if (open) visualsStrip.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

function visualTile(v, i) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'visual-tile';
  b.dataset.visual = v.id;
  b.setAttribute('role', 'radio');
  b.title = v.hint;
  const pic = document.createElement('span');
  pic.className = 'visual-tile-pic';
  pic.style.backgroundPosition = `${(i % 4) * 100 / 3}% ${Math.floor(i / 4) * 50}%`; // 4 x 3 sheet in icons/visualizers.jpg
  const name = document.createElement('span');
  name.className = 'visual-tile-name';
  name.textContent = v.name;
  b.append(pic, name);
  return b;
}
for (const host of [visualsStrip, document.getElementById('visualsGrid')]) {
  host?.append(...VISUALIZERS.map(visualTile));
  host?.addEventListener('click', (e) => {
    const tile = e.target.closest('.visual-tile');
    if (!tile) return;
    haptic('light');
    setVisualizerMode(tile.dataset.visual);
    if (!isReelFullscreen()) { // from the More sheet: show it right away
      closeMoreSheet({ restoreFocus: false });
      toggleFullscreen();
    }
  });
  host?.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const tiles = [...host.children];
    tiles[(tiles.indexOf(document.activeElement) + step + tiles.length) % tiles.length].focus();
  });
}
function markVisualTiles() {
  document.querySelectorAll('.visual-tile').forEach((b) => b.setAttribute('aria-checked', b.dataset.visual === visualizerMode ? 'true' : 'false'));
}
markVisualTiles();
btnVisuals?.addEventListener('click', () => {
  haptic('light');
  if (isReelFullscreen()) toggleVisualsStrip();
  else { toggleFullscreen(); toggleVisualsStrip(true); }
});
document.getElementById('reelStage')?.addEventListener('click', () => toggleVisualsStrip(false));

const settingVisualizer = document.getElementById('settingVisualizer');
function setVisualizerMode(mode, { save = true } = {}) {
  visualizerMode = findVisualizer(mode).id;
  if (save) safeSet(STORAGE_VISUALIZER_KEY, visualizerMode);
  markVisualTiles();
  if (settingVisualizer) settingVisualizer.value = visualizerMode;
  syncVisualizer();
}
if (settingVisualizer) {
  settingVisualizer.replaceChildren(...VISUALIZERS.map((v) => new Option(v.name, v.id)));
  settingVisualizer.value = visualizerMode;
  settingVisualizer.addEventListener('change', (e) => setVisualizerMode(e.target.value));
}
if (settingRecognitionProvider) {
  const currentProvider = localStorage.getItem('lyricwave_recognition_provider') || CONFIG.RECOGNITION_PROVIDER || 'shazam';
  settingRecognitionProvider.value = currentProvider;

  settingRecognitionProvider.addEventListener('change', (e) => {
    const selected = e.target.value;
    mic.setProvider(selected);
    const providerLabel = selected === 'shazam' ? 'Shazam' : (selected === 'audd' ? 'AudD' : 'ACRCloud');
    showAlert(`Recognition engine switched to ${providerLabel}.`, 'info');
  });
}

if (settingDebugMode) {
  settingDebugMode.addEventListener('change', (e) => {
    diagnosticsDrawer?.classList.toggle('hidden', !e.target.checked);
  });
}


// Library backup: one JSON file with songs, artists, playlists and your lyrics (see backup.js).
// Android saves it to Download/LyricWave (or shares it); browsers download it.
const libraryBackup = new LibraryBackup({
  library: libraryCollector.store,
  playlists: playlistStore,
  userLyrics: userLyricsStore,
  exclusive: (fn) => libraryCollector.exclusive(fn)
});
const btnBackupLibrary = document.getElementById('btnBackupLibrary');
const btnRestoreLibrary = document.getElementById('btnRestoreLibrary');
const restoreLibraryFile = document.getElementById('restoreLibraryFile');

/** The Android app's file bridge (saveFile / shareFile, app 1.3.0+), or null elsewhere. */
function nativeFileBridge() {
  try {
    const bridge = window.LyricWaveNative;
    return bridge && typeof bridge.shareFile === 'function' ? bridge : null;
  } catch {
    return null;
  }
}

/** Disables a Settings button and shows `busyText` on it until the returned function is called. */
function markBusy(btn, busyText) {
  if (!btn) return () => {};
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = busyText;
  btn.setAttribute('aria-busy', 'true');
  return () => {
    btn.disabled = false;
    btn.textContent = label;
    btn.removeAttribute('aria-busy');
  };
}

/** UTF-8 text as base64, in chunks so large backups don't overflow the call stack. */
function textToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function backupLibrary() {
  if (!btnBackupLibrary || btnBackupLibrary.disabled) return;
  const native = nativeFileBridge();
  // The Android WebView ignores downloads; older app versions have no file bridge
  if (IS_NATIVE_APP && !native) {
    showAlert('Update the LyricWave app to back up your library.', 'warning');
    return;
  }
  const done = markBusy(btnBackupLibrary, 'Backing up…');
  try {
    const data = await libraryBackup.export();
    const counts = describeCounts(data.counts);
    if (!counts) {
      showAlert('Your library is empty, so there is nothing to back up yet.', 'info');
      return;
    }
    const text = JSON.stringify(data, null, 2);
    const name = backupFileName();
    if (native) {
      const b64 = textToBase64(text);
      let saved = false;
      try { saved = native.canSaveFile?.() !== false && native.saveFile?.(b64, name) === true; } catch { saved = false; }
      if (saved) {
        showAlert(`Backed up ${counts} to Download/LyricWave.`, 'success');
      } else {
        let shared = false;
        try { shared = native.shareFile(b64, name, 'LyricWave library backup') === true; } catch { shared = false; }
        showAlert(shared ? 'Pick where to keep your backup.' : 'Couldn’t save the backup on this device.', shared ? 'info' : 'warning');
      }
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showAlert(`Backed up ${counts}.`, 'success');
  } catch (err) {
    console.warn('Library backup failed:', err);
    showAlert('Couldn’t make the backup on this device.', 'warning');
  } finally {
    done();
  }
}

async function restoreLibrary(file) {
  if (!file) return;
  // Clearing the picker afterwards lets the same file be chosen again
  const clearPicker = () => { if (restoreLibraryFile) restoreLibraryFile.value = ''; };
  if (file.size > MAX_BACKUP_BYTES) {
    showAlert('That file is too large to be a LyricWave backup.', 'warning');
    clearPicker();
    return;
  }
  const done = markBusy(btnRestoreLibrary, 'Restoring…');
  try {
    const result = await libraryBackup.restore(await file.text());
    const changed = describeCounts(result.added) || describeCounts(result.updated);
    showAlert(describeRestore(result), changed ? 'success' : 'info');
    libraryView?.refresh();
  } catch (err) {
    console.warn('Library restore failed:', err);
    showAlert(err instanceof BackupFileError ? err.message : 'Couldn’t restore that backup on this device.', 'warning');
  } finally {
    done();
    clearPicker();
  }
}

btnBackupLibrary?.addEventListener('click', backupLibrary);
btnRestoreLibrary?.addEventListener('click', () => {
  // Android app versions before 1.3.0 (no file bridge) can't open the file picker either
  if (IS_NATIVE_APP && !nativeFileBridge()) {
    showAlert('Update the LyricWave app to restore a backup.', 'warning');
    return;
  }
  restoreLibraryFile?.click();
});
restoreLibraryFile?.addEventListener('change', () => restoreLibrary(restoreLibraryFile.files?.[0]));

// "Clear All Data" handler: wipes everything LyricWave keeps on this device.
async function clearAllLocalData() {
  try { window.LyricWaveNative?.clearNativeData?.(); } catch {}
  try { mic.stop(); } catch {}
  try { engine.stop(); } catch {}
  try { logout(); } catch {}            // Spotify tokens
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('lyricwave_'))
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
  try {
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith('lyricwave_'))
      .forEach((k) => sessionStorage.removeItem(k));
  } catch {}
  const dropDb = (name) => new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    } catch { resolve(); }
  });
  if (typeof indexedDB !== 'undefined') {
    await Promise.all([dropDb('LyricWaveDB'), dropDb('LyricWaveAuthDB')]);
  }
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('lyricwave')).map((k) => caches.delete(k)));
    }
  } catch {}
}

const btnClearAllData = document.getElementById('btnClearAllData');
if (btnClearAllData) {
  let clearArmedTimer = null;
  btnClearAllData.addEventListener('click', async () => {
    if (!clearArmedTimer) {
      btnClearAllData.textContent = 'Tap again';
      clearArmedTimer = setTimeout(() => {
        clearArmedTimer = null;
        btnClearAllData.textContent = 'Clear';
      }, 4000);
      return;
    }
    clearTimeout(clearArmedTimer);
    clearArmedTimer = null;
    btnClearAllData.disabled = true;
    await clearAllLocalData();
    window.location.reload();
  });
}

// "Reset to defaults" handler
if (btnResetDefaults) {
  btnResetDefaults.addEventListener('click', () => {
    // 1. Reset theme to default (prefers-color-scheme)
    const defTheme = getDefaultTheme();
    applyTheme(defTheme);

    // 2. Reset font scale to 100%
    applyFontScale(100);

    // 3. Reset word-by-word reveal to true
    setWordMode(true);

    // 4. Reset sync latency offset to 0
    setOffset(0);

    // 4b. Lyric animation back to Pulse, haptics back on
    setAnimStyle(DEFAULT_ANIM_STYLE);
    hapticsEnabled = true;
    safeSet(STORAGE_HAPTICS_KEY, 'true');
    if (settingHaptics) settingHaptics.checked = true;
    setVisualizerMode(DEFAULT_VISUALIZER);

    // 5. Turn off debug diagnostics
    if (settingDebugMode) {
      settingDebugMode.checked = false;
      diagnosticsDrawer?.classList.add('hidden');
    }

    showAlert('Settings are back to default.', 'info');
  });
}

// =====================================================================
// In-app updates (Android app)
// =====================================================================

/**
 * The Android shell downloads signed web updates in the background (WebUpdater.java) and
 * reports via window.__lyricwaveWebUpdate. Settings > About shows the version and a manual check.
 */
function setupNativeWebUpdates() {
  const bridge = window.LyricWaveNative;
  if (!IS_NATIVE_APP || !bridge || typeof bridge.getAppVersionInfo !== 'function') return;

  const section = document.getElementById('secAbout');
  const versionText = document.getElementById('appVersionText');
  const btnCheck = document.getElementById('btnCheckUpdates');

  const readInfo = () => {
    try { return JSON.parse(bridge.getAppVersionInfo() || '{}'); } catch { return {}; }
  };

  const formatBuild = (seconds) => {
    if (!seconds) return '';
    const d = new Date(seconds * 1000);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  const applyUpdate = () => {
    try { bridge.applyWebUpdate(); } catch {}
  };

  const render = (state) => {
    const info = readInfo();
    if (versionText) {
      const build = formatBuild(info.webVersion);
      versionText.textContent = [info.versionName ? `v${info.versionName}` : '', build ? `updated ${build}` : '']
        .filter(Boolean).join(' · ') || '—';
    }
    if (!btnCheck) return;
    btnCheck.classList.toggle('hidden', !info.updatesEnabled);
    btnCheck.disabled = state === 'checking';
    btnCheck.textContent = info.updateReady ? 'Update' : (state === 'checking' ? 'Checking…' : 'Check');
  };

  const promptReload = () => {
    showAlert('A new version of LyricWave is ready.', 'success', {
      action: { label: 'Reload', onClick: applyUpdate },
      duration: 0
    });
  };

  let needsAppNoticeShown = false;
  window.__lyricwaveWebUpdate = ({ status, manual } = {}) => {
    render(status);
    if (status === 'ready') {
      promptReload();
    } else if (manual && status === 'up-to-date') {
      showAlert("You're on the latest version.", 'info');
    } else if (status === 'needs-app-update' && (manual || !needsAppNoticeShown)) {
      needsAppNoticeShown = true;
      showAlert('This update needs a newer app. Download the latest APK from GitHub.', 'warning');
    } else if (manual && status === 'error') {
      showAlert("Couldn't check for updates. Try again later.", 'warning');
    }
  };

  btnCheck?.addEventListener('click', () => {
    if (readInfo().updateReady) {
      applyUpdate();
      return;
    }
    render('checking');
    try { bridge.checkForWebUpdate(); } catch { render(); }
  });

  section?.classList.remove('hidden');
  render();
  setupUpdateAdminPanel(bridge, { readInfo, render, applyUpdate });
  // An update finished downloading before this page loaded (e.g. during a previous session).
  if (readInfo().updateReady) promptReload();
}

/** Admin panel (Settings > App updates): versions, channel, notifications and roll back. */
function setupUpdateAdminPanel(bridge, { render, applyUpdate }) {
  const sec = document.getElementById('secUpdates');
  if (!sec || typeof bridge.getUpdateAdminInfo !== 'function') return;
  const installed = document.getElementById('updInstalled');
  const latest = document.getElementById('updLatest');
  const btnNow = document.getElementById('btnUpdNow');
  const channel = document.getElementById('updChannel');
  const notify = document.getElementById('updNotify');
  const notifySub = document.getElementById('updNotifySub');
  const btnRollback = document.getElementById('btnUpdRollback');

  const read = () => {
    try { return JSON.parse(bridge.getUpdateAdminInfo() || '{}'); } catch { return {}; }
  };
  const when = (seconds) => {
    if (!seconds) return 'unknown';
    return new Date(seconds * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  const label = (info) => {
    if (info.ready) return 'Ready to install';
    if (info.lastStatus === 'needs-app-update') return 'Needs a newer app';
    if (info.lastStatus === 'error') return "Couldn't reach the server";
    if (!info.latest) return info.paused ? 'Automatic updates paused' : 'Not checked yet';
    if (info.latest > info.serving) return `Build ${when(info.latest)}`;
    return 'You have the latest';
  };

  const paint = () => {
    const info = read();
    const onBuiltIn = !info.serving || info.serving === info.builtIn;
    installed.textContent = `${onBuiltIn ? 'Built-in' : 'Update'} · ${when(info.serving)}`;
    latest.textContent = label(info);
    btnNow.textContent = info.ready ? 'Update now' : 'Check now';
    channel.value = info.channel === 'test' ? 'test' : 'stable';
    notify.checked = info.notifications !== false;
    notifySub.textContent = info.notifications !== false && info.notificationsAllowed === false
      ? 'Allow notifications for LyricWave in Android settings'
      : 'Tap one to update';
    btnRollback.disabled = onBuiltIn;
    render();
  };

  btnNow.addEventListener('click', () => {
    if (read().ready) { applyUpdate(); return; }
    latest.textContent = 'Checking…';
    try { bridge.checkForWebUpdate(); } catch {}
    setTimeout(paint, 2500);
    setTimeout(paint, 8000);
  });
  channel.addEventListener('change', () => {
    try { bridge.setUpdateChannel(channel.value); } catch {}
    showAlert(channel.value === 'test' ? 'Following test builds.' : 'Following stable updates.', 'info');
    paint();
  });
  notify.addEventListener('change', () => {
    try { bridge.setUpdateNotifications(notify.checked); } catch {}
    setTimeout(paint, 800);
  });
  btnRollback.addEventListener('click', () => {
    try { bridge.rollbackWebUpdate(); } catch {}
  });

  const prev = window.__lyricwaveWebUpdate;
  window.__lyricwaveWebUpdate = (arg) => {
    if (typeof prev === 'function') prev(arg);
    paint();
  };
  sec.classList.remove('hidden');
  paint();
}

// =====================================================================
// PWA & Offline Support
// =====================================================================

function setupPWA() {
  if (IS_NATIVE_APP) {
    // Assets are bundled in the APK. A service worker here would bypass the native asset
    // loader and could serve stale files after an app update, so make sure none is active.
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations?.()
        .then((regs) => regs.forEach((r) => r.unregister()))
        .catch(() => {});
    }
    return;
  }
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        // Check for service worker updates immediately on page load
        if (reg) {
          reg.update().catch(() => {});
        }
      }).catch(() => {});
    });

    // A new version took over. Offer it instead of reloading: a reload would throw away the song on
    // screen. On the very first visit there was no old version, so there is nothing to offer.
    let hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      showAlert('A new version of LyricWave is ready.', 'info', {
        action: { label: 'Refresh', onClick: () => window.location.reload() },
        duration: 0
      });
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    btnInstallPwa.classList.remove('hidden');
  });

  btnInstallPwa.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') btnInstallPwa.classList.add('hidden');
    deferredInstallPrompt = null;
  });

  window.addEventListener('appinstalled', () => {
    btnInstallPwa.classList.add('hidden');
    deferredInstallPrompt = null;
  });
}

function setupNetworkMonitoring() {
  const updateOnline = () => {
    if (!navigator.onLine) {
      offlineBanner.classList.remove('hidden', 'recovered');
      offlineBannerText.textContent = 'You’re offline. Songs you opened before still work.';
    } else {
      if (!offlineBanner.classList.contains('hidden')) {
        offlineBanner.classList.add('recovered');
        offlineBannerText.textContent = 'Back online';
        setTimeout(() => offlineBanner.classList.add('hidden'), 3000);
      }
    }
  };
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  if (!navigator.onLine) updateOnline();
}

/**
 * Transient toast notifications (replaces the old pinned alert banner).
 * One toast at a time: a new message replaces the visible one. info/success auto-dismiss after 3.5s,
 * warning after 6s, danger stays until closed. Timers pause while the toast is hovered or focused.
 */
const TOAST_ICONS = {
  info: icon('info'),
  success: icon('check'),
  warning: icon('alert'),
  danger: icon('alert')
};
const TOAST_DURATION_MS = { info: 3500, success: 3500, warning: 6000, danger: 0 };
const TOAST_EXIT_MS = 300;
let activeToast = null;
let toastDismissTimer = null;

function clearToastTimer() {
  if (toastDismissTimer) {
    clearTimeout(toastDismissTimer);
    toastDismissTimer = null;
  }
}

/** Remove a toast: animated (.is-out) by default, instantly when it is being replaced. */
function dismissToast(toast, immediate = false) {
  if (!toast) return;
  if (toast === activeToast) {
    activeToast = null;
    clearToastTimer();
  }
  if (immediate) {
    toast.remove();
    return;
  }
  toast.classList.remove('is-in');
  toast.classList.add('is-out');
  setTimeout(() => toast.remove(), TOAST_EXIT_MS);
}

function scheduleToastDismiss(toast, durationMs) {
  clearToastTimer();
  if (!durationMs) return;
  toastDismissTimer = setTimeout(() => dismissToast(toast), durationMs);
}

/**
 * @param {string} message
 * @param {'info'|'success'|'warning'|'danger'} [type]
 * @param {{ action?: { label: string, onClick: () => void }, duration?: number }} [options]
 *   action adds a button to the toast; duration (ms, 0 = stay until dismissed) overrides the default.
 */
function showAlert(message, type = 'info', options = {}) {
  if (!toastRegion) return;
  if (type === 'error') type = 'danger'; // card.js / library / playlists report failures as 'error'
  const kind = Object.prototype.hasOwnProperty.call(TOAST_DURATION_MS, type) ? type : 'info';
  const duration = typeof options.duration === 'number' ? options.duration : TOAST_DURATION_MS[kind];

  if (activeToast) dismissToast(activeToast, true);

  const toast = document.createElement('div');
  toast.className = `toast toast-${kind}`;
  toast.setAttribute('role', kind === 'danger' ? 'alert' : 'status');

  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = TOAST_ICONS[kind];

  const msg = document.createElement('span');
  msg.className = 'toast-msg';
  msg.textContent = String(message ?? '');

  const closeBtn = document.createElement('button');
  closeBtn.className = 'toast-close';
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.innerHTML = '&times;';
  closeBtn.addEventListener('click', () => dismissToast(toast));

  toast.append(icon, msg);
  if (options.action) {
    const actionBtn = document.createElement('button');
    actionBtn.className = 'toast-action';
    actionBtn.type = 'button';
    actionBtn.textContent = options.action.label;
    actionBtn.addEventListener('click', () => {
      dismissToast(toast);
      options.action.onClick();
    });
    toast.append(actionBtn);
  }
  toast.append(closeBtn);

  // Keep the message on screen while the user is reading / interacting with it.
  // Resume only when neither the pointer nor keyboard focus is on it.
  let hovered = false;
  let focused = false;
  const update = () => {
    if (toast !== activeToast) return;
    if (hovered || focused) clearToastTimer();
    else scheduleToastDismiss(toast, duration);
  };
  toast.addEventListener('pointerenter', () => { hovered = true; update(); });
  toast.addEventListener('pointerleave', () => { hovered = false; update(); });
  toast.addEventListener('focusin', () => { focused = true; update(); });
  toast.addEventListener('focusout', (e) => { if (!toast.contains(e.relatedTarget)) { focused = false; update(); } });

  toastRegion.appendChild(toast);
  activeToast = toast;
  void toast.offsetWidth; // commit the start state so the enter transition runs
  toast.classList.add('is-in');
  scheduleToastDismiss(toast, duration);
}

function formatMs(ms) {
  if (!ms || isNaN(ms) || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** Drop "(Remastered 2011)", "- Live", "feat. X" etc. so the search finds every version. */
function cleanTitleForSearch(title) {
  return String(title || '')
    .replace(/\s*[\(\[].*?[\)\]]/g, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s*(feat\.|ft\.|featuring)\s.*$/i, '')
    .trim() || String(title || '');
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (/^(https?:\/\/|data:image\/)/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

// =====================================================================
// Initialize App
// =====================================================================

async function init() {
  setupPWA();
  setupNativeWebUpdates();
  setupNetworkMonitoring();

  applyTheme(currentTheme);
  applyFontScale(currentFontScale);
  setWordMode(isWordMode);
  setAnimStyle(currentAnimStyle, { persist: false });
  applyLyricFont(safeGet(STORAGE_LYRIC_FONT_KEY), { persist: false });
  applyLyricColor(safeGet(STORAGE_LYRIC_COLOR_KEY), { persist: false });
  updateOffsetUI();
  renderRecentSongs();

  // Setup Developer Mode Banner (Active ONLY on localhost or with ?dev=1)
  if (isDevMode()) {
    const isConfigured = Boolean(CONFIG.CLIENT_ID && CONFIG.CLIENT_ID !== 'YOUR_SPOTIFY_CLIENT_ID');
    devModeBanner.classList.remove('hidden');

    if (isConfigured) {
      devClientIdStatus.className = 'dev-status-row ok';
      devClientIdStatus.innerHTML = `<span>${icon('check', 'sm')} Client ID: Configured</span>`;
    } else {
      devClientIdStatus.className = 'dev-status-row warn';
      devClientIdStatus.innerHTML = `<span>${icon('alert', 'sm')} Client ID: Unconfigured in config.js</span>`;
    }

    devRedirectStatus.className = 'dev-status-row ok';
    devRedirectStatus.innerHTML = `<span>${icon('check', 'sm')} Redirect URI: ${escapeHtml(CONFIG.REDIRECT_URI)}</span>`;
  } else {
    devModeBanner.classList.add('hidden');
  }

  // Check Spotify callback & auth state
  try {
    const callbackResult = await handleRedirectCallback();
    if (callbackResult.status === 'success') {
      showAlert('Connected to Spotify.', 'success');
      openConnectSpotify();
    } else if (callbackResult.status === 'error') {
      showAlert(callbackResult.error, 'danger');
      openConnectSpotify();
    }
  } catch (err) {
    console.warn('Callback error:', err);
  }

  if (isAuthenticated()) {
    try {
      let profile = getStoredUserProfile() || await fetchUserProfile();
      showSpotifyLoggedIn(profile);
    } catch {
      showSpotifyLoggedOut();
    }
  } else {
    showSpotifyLoggedOut();
  }

  if (IS_NATIVE_APP) {
    setupAndroidApp({
      activateTab,
      showAlert,
      haptic,
      closeStage: () => closeStage({ userInitiated: true }),
      reapplyTheme: () => applyTheme(currentTheme),
      engine: () => engine,
      listen: startListeningNow,
      search: (query) => {
        closeStage({ restoreFocus: false });
        activateTab('search');
        searchInput.value = query;
        if (query) runSearch(query, 0);
        else searchInput.focus();
      },
      resume: (track, positionMs, playing) => {
        activateTab('search'); // the Now tab would hand the screen to the (silent) music app
        engine.connectSource(searchSource);
        searchSource.selectTrack(track, playing);
        engine.seekMs(positionMs);
      },
      backup: libraryBackup
    });
  }

  // 6. First-Run Onboarding Hint
  if (firstRunHint && btnDismissFirstRun) {
    updateFirstRunHint();
    btnDismissFirstRun.addEventListener('click', () => {
      firstRunHint.classList.add('hidden');
      localStorage.setItem(STORAGE_FIRST_RUN_DISMISSED_KEY, 'true');
    });
  }

  // 7. Share Button: Copies a deep link (?q=artist+title)
  if (btnShareSong) {
    btnShareSong.addEventListener('click', async () => {
      haptic('light');
      closeMoreSheet();
      const track = engine.track;
      if (!track || !track.title) return;
      const artist = track.artist || track.artists || '';
      const query = `${artist} ${track.title}`.trim();
      const shareBase = IS_NATIVE_APP
        ? (CONFIG.PUBLIC_WEB_URL || 'https://lyricwave.pages.dev/')
        : window.location.origin + window.location.pathname;
      const url = new URL(shareBase);
      url.searchParams.set('q', query);
      const shareUrl = url.toString();

      // Phones have a proper share sheet; computers copy the link
      if (navigator.share && window.matchMedia?.('(pointer: coarse)').matches) {
        try {
          await navigator.share({ title: `${track.title} by ${artist}`, text: `Lyrics for ${track.title} by ${artist}`, url: shareUrl });
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(shareUrl);
          showAlert('Link copied.', 'success');
        } catch {
          prompt('Copy this share link:', shareUrl);
        }
      } else {
        prompt('Copy this share link:', shareUrl);
      }
    });
  }

  btnDockShare?.addEventListener('click', () => btnShareSong?.click());

  // 8. Deep-Link Query (?q=artist+title) support: opens app on Search with that song loaded
  const urlParams = new URLSearchParams(window.location.search);
  const deepQuery = urlParams.get('q');
  if (deepQuery && deepQuery.trim()) {
    const searchTab = document.getElementById('tabSearch');
    if (searchTab) searchTab.click();
    if (searchInput) {
      searchInput.value = deepQuery.trim();
      btnClearSearch?.classList.remove('hidden');
      searchResults.innerHTML = `
        <div class="search-prompt" role="status">
          <div class="spinner" aria-hidden="true"></div>
          <p>Opening the shared song…</p>
        </div>
      `;
      try {
        const results = await searchTracks(deepQuery.trim(), 10, { country: storeCountry });
        renderSearchResults(results);
        if (results && results.length > 0) {
          // Select and auto-start first matched track
          engine.connectSource(searchSource);
          searchSource.selectTrack(results[0], true);
        }
      } catch (err) {
        console.warn('Deep query search failed:', err);
        runSearch(deepQuery.trim(), 0);
      }
    }
  }

  // 9. Restore previously selected tab if saved (e.g. charts, search, mic)
  if (!deepQuery && activeTab) {
    const tabToRestore = document.querySelector(`.source-tab[data-tab="${activeTab}"]`);
    if (tabToRestore && activeTab !== 'mic') {
      tabToRestore.click();
    }
  }

  renderSearchRecent();
  removeOldAccountData();
}

/** Accounts were removed (they only ever worked on one device): delete what they left behind. */
function removeOldAccountData() {
  try { localStorage.removeItem('lyricwave_current_user'); } catch {}
  try { indexedDB.deleteDatabase('LyricWaveAuthDB'); } catch {}
}

/** Jump to Connect > Spotify (there is no standalone Spotify tab any more). */
function openConnectSpotify() {
  document.getElementById('tabConnect')?.click();
  switchConnectSubTab('spotify');
}

document.addEventListener('DOMContentLoaded', init);


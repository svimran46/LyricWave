/**
 * LyricWave Android layout and features: everything that only makes sense inside the Android app.
 *
 * app.js calls setupAndroidApp() once. The Android side is android/.../MainActivity.java
 * (window.LyricWaveNative); every call is guarded, so an app without a method just lacks that row.
 */

const bridge = () => (typeof window !== 'undefined' ? window.LyricWaveNative : null);
const call = (name, ...args) => { try { return bridge()?.[name]?.(...args); } catch { return undefined; } };
const parse = (text, fallback) => { try { return JSON.parse(text) ?? fallback; } catch { return fallback; } };
const has = (name) => typeof bridge()?.[name] === 'function';

/** { dark, fontScale, colors } from Android; colors are the wallpaper colours (Android 12+) or null. */
export function systemTheme() {
  const t = parse(call('getSystemTheme'), null);
  if (t) return t;
  const dark = typeof matchMedia !== 'function' || !matchMedia('(prefers-color-scheme: light)').matches;
  return { dark, colors: null };
}

/**
 * "system" and "material" are built on the existing themes: which one to use, plus colours to set.
 * @returns {{base:string, vars:Object<string,string>}}
 */
export function resolveTheme(id, sys = systemTheme()) {
  if (id === 'system') return { base: sys.dark ? 'indigo' : 'paper', vars: {} };
  if (id !== 'material') return { base: id, vars: {} };
  const c = sys.colors;
  if (!c) return { base: sys.dark ? 'mono' : 'paper', vars: {} };
  return sys.dark ? {
    base: 'mono',
    vars: {
      '--bg': c.neutral900, '--bg-elevated': c.neutral800, '--surface': c.neutral800, '--text': c.neutral50, '--text-muted': c.muted300,
      '--accent': c.accent200, '--accent-contrast': c.neutral900, '--wave-1': c.accent200, '--wave-2': c.third200,
      '--lyric-active': c.neutral10, '--lyric-dim': c.muted300, '--reel-word-revealed': c.neutral10, '--reel-word-unrevealed': c.muted300,
      '--reel-text-color': c.neutral10, '--reel-box-bg': c.neutral800, '--stage-bg': c.neutral900
    }
  } : {
    base: 'paper',
    vars: {
      '--bg': c.neutral50, '--bg-elevated': c.neutral10, '--surface': c.neutral10, '--text': c.neutral900, '--text-muted': c.muted700,
      '--accent': c.accent600, '--accent-contrast': '#ffffff', '--wave-1': c.accent600, '--wave-2': c.third600,
      '--lyric-active': c.neutral900, '--lyric-dim': c.muted700, '--reel-word-revealed': c.neutral900, '--reel-word-unrevealed': c.muted700,
      '--reel-text-color': c.neutral900, '--reel-box-bg': c.neutral10, '--reel-box-border': `1px solid ${c.muted300}`, '--stage-bg': c.neutral50
    }
  };
}

/** Timed lines as LRC text, for the floating window. "" when they may not leave the page. */
/** `roman` holds the English-letter lines; they go first, then the original after a unit separator. */
export function toLrc(lyrics, roman = []) {
  if (lyrics?.status !== 'synced' || lyrics.source === 'musixmatch' || lyrics.rights?.source === 'musixmatch') return '';
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return (lyrics.syncedLines || []).map((l, i) => ({ ...l, roman: roman[i] || '' })).filter((l) => Number.isFinite(l.timeMs)).map((l) => {
    const ms = Math.max(0, Math.round(l.timeMs));
    return `[${p(Math.floor(ms / 60000))}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}]${l.roman ? `${l.roman.replace(/\s+/g, ' ')}\u001f` : ''}${String(l.text || '').replace(/\s+/g, ' ')}`;
  }).join('\n');
}

const RESUME_KEY = 'lyricwave_resume';
const RESUME_MS = 30 * 60 * 1000;
/** Songs the user opened themselves come back after Android closed the app; followed songs do so anyway. */
export function resumePoint(saved, now = Date.now()) {
  if (!saved?.track?.title || !Number.isFinite(saved.positionMs) || !Number.isFinite(saved.at)) return null;
  const away = now - saved.at;
  if (away < 0 || away > RESUME_MS) return null;
  const positionMs = saved.positionMs + (saved.playing ? away : 0);
  const length = Number(saved.track.durationMs) || 0;
  return length && positionMs >= length ? null : { track: saved.track, positionMs, playing: Boolean(saved.playing) };
}

const svg = (id) => `<svg class="icon icon--sm" width="18" height="18" aria-hidden="true" focusable="false"><use href="#i-${id}"/></svg>`;
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const size = (bytes) => (bytes > 0 ? ` (${(bytes / 1048576).toFixed(1)} MB)` : '');

/**
 * @param {object} app
 * @param {(tab:string)=>void} app.activateTab
 * @param {(message:string, type?:string, options?:object)=>void} app.showAlert
 * @param {()=>void} app.listen           start identifying with the microphone
 * @param {(query:string)=>void} app.search
 * @param {(kind:string)=>void} app.haptic
 * @param {()=>void} app.closeStage
 * @param {()=>void} app.reapplyTheme
 * @param {()=>object} app.engine
 * @param {(track:object, positionMs:number, playing:boolean)=>void} app.resume
 * @param {{export:()=>Promise<object>, restore:(text:string)=>Promise<object>}} app.backup
 */
export function setupAndroidApp(app) {
  const root = document.documentElement;
  root.classList.add('native');
  const $ = (id) => document.getElementById(id);

  // ---- Four tabs: Now, Search, Charts, Library. Listen is a button, accounts live in Settings. ----
  const now = $('tabPhone');
  now?.querySelector('.tab-label')?.replaceChildren('Now');
  now?.querySelector('use')?.setAttribute('href', '#i-music');
  $('tabMic')?.classList.add('hidden');
  $('tabConnect')?.classList.add('hidden');

  const gear = $('btnOpenSettings');
  gear?.querySelector('use')?.setAttribute('href', '#i-settings');
  gear?.setAttribute('aria-label', 'Settings');
  gear?.setAttribute('title', 'Settings');
  $('settingsTitle')?.replaceChildren('Settings');
  const nav = $('drawerNav');
  nav?.querySelector('.set-section-title')?.classList.add('hidden');
  $('tabConnect')?.querySelector('.tab-label')?.replaceChildren('Last.fm and Spotify'); // also names the row in Settings
  $('btnOpenShortcuts')?.classList.add('hidden');

  // Six themes first, the rest under More themes
  const more = document.querySelector('#themeMore .theme-swatch-grid');
  document.querySelectorAll('.theme-swatch-card').forEach((c) => {
    if (!['system', 'material', 'mono', 'paper', 'adaptive', 'indigo'].includes(c.dataset.themeCard)) more?.append(c);
  });

  // ---- Song screen: the lines after the next one, so there is more to read than one line ----
  const next = $('reelNextLine');
  if (next) {
    const upcoming = el('<div class="reel-upcoming"></div>');
    next.replaceWith(upcoming);
    upcoming.append(next, el('<div class="reel-ambient-line reel-queue" aria-hidden="true"></div>'), el('<div class="reel-ambient-line reel-queue" aria-hidden="true"></div>'));
  }

  // ---- Now screen ----
  const openLyrics = $('btnPhoneNowOpen'), miniPlay = $('btnMiniPlay');
  if (openLyrics && miniPlay) {
    const actions = el('<div class="phone-now-actions"></div>');
    openLyrics.replaceWith(actions);
    const play = el('<button type="button" class="phone-now-play"></button>');
    const copy = () => { play.innerHTML = miniPlay.innerHTML.replace(/ id="[^"]*"/g, ''); play.setAttribute('aria-label', miniPlay.getAttribute('aria-label') || 'Play'); };
    copy();
    new MutationObserver(copy).observe(miniPlay, { attributes: true, childList: true, subtree: true });
    play.addEventListener('click', () => miniPlay.click());
    actions.append(openLyrics, play);
  }
  const panel = $('panelPhone');
  const extras = el(`<div class="now-extras">
    <div class="now-apps hidden" id="nowApps" role="group" aria-label="Open a music app"></div>
    <button type="button" class="btn btn-ghost btn-block now-listen">${svg('mic')} Identify a song around you</button>
    <section class="set-group now-live hidden" id="nowLive" aria-label="Lyrics outside LyricWave">
      <div class="set-row"><label class="set-row-label" for="liveFloating">Floating lyrics<span class="set-row-sub">Over any app. Drag to move, tap for buttons.</span></label>
        <label class="switch"><input id="liveFloating" type="checkbox"><span class="slider-round"></span></label></div>
      <div class="set-row"><label class="set-row-label" for="liveNotification">Lock screen and notification<span class="set-row-sub">The current line, with song buttons.</span></label>
        <label class="switch"><input id="liveNotification" type="checkbox"><span class="slider-round"></span></label></div>
    </section></div>`);
  panel?.append(extras);
  const recent = $('sidebarRecentSection');
  if (recent && panel) panel.append(recent);
  extras.querySelector('.now-listen').addEventListener('click', () => { app.haptic('light'); app.listen(); });
  const searchPrompt = document.querySelector('#panelSearch .search-box-wrap');
  const mic = el(`<button type="button" class="btn btn-ghost btn-block now-listen">${svg('mic')} Identify a song around you</button>`);
  mic.addEventListener('click', () => { app.haptic('light'); app.listen(); });
  searchPrompt?.append(mic);

  const showApps = () => {
    extras.querySelector('.now-listen').classList.toggle('hidden', !call('hasMediaAccess')); // the setup card has its own microphone button
    const list = parse(call('getMusicApps'), []).slice(0, 4), box = $('nowApps');
    box.replaceChildren(...list.map((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-ghost';
      b.textContent = `Open ${a.name}`;
      b.addEventListener('click', () => { app.haptic('light'); call('openMusicApp', a.package); });
      return b;
    }));
    box.classList.toggle('hidden', !list.length || !call('hasMediaAccess'));
  };

  // ---- Floating lyrics, notification ----
  const floating = $('liveFloating'), notification = $('liveNotification');
  const sheetRow = el(`<button id="btnFloatingLyrics" class="sheet-row" type="button" aria-pressed="false">${svg('window')}<span class="sheet-row-label">Floating lyrics</span><span class="sheet-row-value"></span></button>`);
  $('btnMiniWindow')?.before(sheetRow);
  $('btnMiniWindow')?.classList.add('hidden');
  let asked = null; // the feature waiting for its permission
  const live = () => parse(call('getLiveLyrics'), null);
  const paint = () => {
    const s = live();
    $('nowLive').classList.toggle('hidden', !s || !s.access);
    sheetRow.classList.toggle('hidden', !s);
    if (!s) return;
    floating.checked = s.floating;
    notification.checked = s.notification && s.notificationsAllowed;
    sheetRow.setAttribute('aria-pressed', s.floating ? 'true' : 'false');
    sheetRow.querySelector('.sheet-row-value').textContent = s.floating ? 'On' : 'Off';
  };
  const setFloating = (on) => {
    const s = live();
    if (!s) return;
    if (on && !s.access) {
      app.showAlert('First turn on Notification access, so LyricWave knows which song is playing.', 'info');
      app.activateTab('phone');
      return;
    }
    if (on && !s.overlay) {
      asked = 'floating';
      app.showAlert('Allow LyricWave to appear on top of other apps, then come back.', 'info');
    } else if (on) app.showAlert('Floating lyrics are on. Open your music app to see them.', 'success');
    call('setFloatingLyrics', on);
    setTimeout(paint, 150);
  };
  floating.addEventListener('change', () => { app.haptic('light'); setFloating(floating.checked); });
  sheetRow.addEventListener('click', () => setFloating(!live()?.floating));
  notification.addEventListener('change', () => {
    app.haptic('light');
    const on = notification.checked, s = live();
    if (on && s && !s.notificationsAllowed) asked = 'notification';
    call('setNotificationLyrics', on);
    if (!on) setTimeout(paint, 150);
  });

  // Coming back from Android's permission screens
  window.__lyricwaveResumed = () => {
    const s = live();
    if (asked === 'floating' && s?.overlay) {
      asked = null;
      setFloating(true);
    } else if (asked === 'notification' && s) {
      if (!s.notificationsAllowed) {
        app.showAlert('Notifications are off for LyricWave.', 'warning', { action: { label: 'Settings', onClick: () => call('openNotificationSettings') } });
        call('setNotificationLyrics', false);
      }
      asked = null;
    }
    paint();
    showApps();
  };
  showApps();
  paint();

  // ---- Song buttons for the followed music app ----
  const control = (action) => () => call('mediaControl', action, -1);
  const songButton = (id, label, path, action) => {
    const b = el(`<button id="${id}" class="dock-btn dock-song" type="button" aria-label="${label}"><svg class="icon" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true" focusable="false"><path d="${path}"/></svg></button>`);
    b.addEventListener('click', control(action));
    return b;
  };
  $('btnSeekBack')?.after(songButton('btnSongPrevious', 'Previous song', 'M6 6h2v12H6zM9.5 12l8.5 6V6z', 'previous'));
  $('btnSeekForward')?.before(songButton('btnSongNext', 'Next song', 'M6 18l8.5-6L6 6zM16 6h2v12h-2z', 'next'));

  // ---- Swipe the Now Playing screen down to close it ----
  const stage = $('activePlaybackView');
  let from = null;
  stage?.addEventListener('touchstart', (e) => {
    const ok = e.touches.length === 1 && stage.scrollTop <= 0 && !document.body.classList.contains('fullscreen-reel-mode')
      && e.target.closest('.stage-header, .stage-hero') && !e.target.closest('input, .visuals-strip');
    from = ok ? { x: e.touches[0].clientX, y: e.touches[0].clientY, dy: 0 } : null;
  }, { passive: true });
  stage?.addEventListener('touchmove', (e) => {
    if (!from) return;
    const dx = e.touches[0].clientX - from.x, dy = e.touches[0].clientY - from.y;
    if (dy < -8 || Math.abs(dx) > Math.max(24, dy)) { from = null; stage.style.transform = ''; return; }
    from.dy = dy;
    if (dy > 12) stage.style.transform = `translateY(${Math.round((dy - 12) * 0.8)}px)`;
  }, { passive: true });
  const release = () => {
    const far = from && from.dy > 120;
    from = null;
    if (stage) stage.style.transform = '';
    if (far) { app.haptic('light'); app.closeStage(); }
  };
  stage?.addEventListener('touchend', release);
  stage?.addEventListener('touchcancel', () => { from = null; stage.style.transform = ''; });

  // ---- Tiles, shortcuts and songs shared from other apps ----
  const runLaunch = (l) => {
    if (l.action === 'identify') app.listen();
    else if (l.action === 'search') app.search('');
    else if (l.action === 'floating-setup') { app.closeStage(); app.activateTab('phone'); setFloating(true); }
    else if (l.action === 'share') {
      if (l.query) app.search(l.query);
      else app.showAlert("Couldn't find a song in what you shared.", 'warning');
    }
  };
  const takeLaunch = () => parse(call('takeLaunchAction') || 'null', null);
  window.__lyricwaveLaunch = () => { const l = takeLaunch(); if (l) runLaunch(l); };

  // ---- The phone's light/dark setting, wallpaper colours and text size ----
  window.__lyricwaveSystemTheme = () => {
    root.style.setProperty('--ui-zoom', String(Math.max(1, Math.min(2, (Number(systemTheme().fontScale) || 1) * (systemTheme().textSize || 100) / 100))));
    app.reapplyTheme();
  };
  window.__lyricwaveSystemTheme();
  if (has('setTextSize')) {
    const size = el(`<div class="set-row"><label class="set-row-label" for="settingTextSize">Text size</label><select id="settingTextSize" class="set-select"><option value="85">Small</option><option value="92">Normal</option><option value="100">Large</option></select></div>`);
    const pick = size.querySelector('select');
    pick.value = String(systemTheme().textSize || 92);
    pick.addEventListener('change', () => { call('setTextSize', Number(pick.value)); window.__lyricwaveSystemTheme(); });
    $('settingFontSize')?.closest('.set-block')?.before(size);
  }

  // ---- App updates ----
  const about = $('btnCheckUpdates')?.closest('.set-row');
  const row = el(`<div class="set-row" id="rowAppUpdate"><span class="set-row-text"><span class="set-row-label">New versions</span><span class="set-row-sub" role="status"></span></span><button type="button" class="set-btn">Check</button></div>`);
  const sub = row.querySelector('.set-row-sub'), button = row.querySelector('button');
  let offered = '', manual = false;
  const act = () => {
    const u = parse(call('getAppUpdate'), {});
    if (u.state === 'available') call('downloadAppUpdate');
    else if (u.state === 'ready') {
      if (call('installAppUpdate') === false) app.showAlert('Allow LyricWave to install updates, then tap Install again.', 'info');
    } else { manual = true; call('checkAppUpdate'); }
  };
  const showUpdate = (u) => {
    const state = u?.state || 'idle';
    sub.textContent = {
      checking: 'Checking…', downloading: `Downloading ${u.progress || 0}%`, available: `Version ${u.version} is out${size(u.size)}`,
      ready: `Version ${u.version} is ready to install`, error: "Couldn't reach GitHub"
    }[state] || 'You have the latest version';
    button.textContent = { available: 'Download', ready: 'Install', error: 'Try again' }[state] || 'Check';
    button.disabled = state === 'checking' || state === 'downloading';
    if ((state === 'available' || state === 'ready') && offered !== state + u.version) {
      offered = state + u.version;
      app.showAlert(state === 'ready' ? `LyricWave ${u.version} is ready to install.` : `LyricWave ${u.version} is out${size(u.size)}.`, 'success',
        { action: { label: state === 'ready' ? 'Install' : 'Download', onClick: act }, duration: 12000 });
    } else if (state === 'error' && manual) app.showAlert("Couldn't reach GitHub. Try again later.", 'warning');
    if (state !== 'checking') manual = false;
  };
  if (has('getAppUpdate') && about) {
    root.classList.add('app-updates'); // one Check button, for the whole app
    about.after(row);
    button.addEventListener('click', act);
    window.__lyricwaveAppUpdate = showUpdate;
    showUpdate(parse(call('getAppUpdate'), {}));
  }

  // ---- A copy of the library that Android's own backup brings to a new phone ----
  const toB64 = (text) => { const b = new TextEncoder().encode(text); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
  const count = (d) => Object.values(d?.counts || {}).reduce((n, v) => n + (Number(v) || 0), 0);
  (async () => {
    if (!has('readAutoBackup')) return;
    try {
      const mine = await app.backup.export();
      if (count(mine) === 0 && !localStorage.getItem('lyricwave_auto_restored')) {
        const saved = call('readAutoBackup');
        if (saved) {
          const r = await app.backup.restore(new TextDecoder().decode(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0))));
          if (r) app.showAlert('Your library is back from your phone’s backup.', 'success');
        }
      }
      localStorage.setItem('lyricwave_auto_restored', '1');
    } catch (err) { console.warn('Automatic restore failed:', err); }
  })();
  let backupKey = '';
  const saveCopy = async () => {
    if (!has('saveAutoBackup')) return;
    try {
      const data = await app.backup.export(), text = JSON.stringify(data), key = `${count(data)}:${text.length}`;
      if (count(data) && key !== backupKey && call('saveAutoBackup', toB64(text))) backupKey = key;
    } catch (err) { console.warn('Automatic backup failed:', err); }
  };

  // ---- Bring the song back when Android closed the app in the background ----
  const remember = () => {
    const e = app.engine(), t = e?.track;
    try {
      if (!t || !['search', 'mic', 'chart', 'library'].includes(t.source)) { localStorage.removeItem(RESUME_KEY); return; }
      localStorage.setItem(RESUME_KEY, JSON.stringify({
        track: { id: t.id, title: t.title, artist: t.artist, album: t.album || '', albumArt: /^https?:/.test(t.albumArt || '') ? t.albumArt : '', durationMs: e.durationMs || (e.durationSec || 0) * 1000, durationEstimated: Boolean(t.durationEstimated), source: t.source },
        positionMs: e.getPositionMs(), playing: Boolean(e.isPlaying), at: Date.now()
      }));
    } catch {}
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { remember(); saveCopy(); }
  });
  const launch = takeLaunch();
  const back = launch ? null : resumePoint(parse(localStorage.getItem(RESUME_KEY), null));
  try { localStorage.removeItem(RESUME_KEY); } catch {}
  if (launch) runLaunch(launch);
  else if (back && !parse(call('getNowPlaying'), {}).isPlaying) app.resume(back.track, back.positionMs, back.playing);
}

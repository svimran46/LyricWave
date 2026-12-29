const { contextBridge, ipcRenderer } = require('electron');

// Latest OS media-session snapshot, pushed by the main process. The Android-style bridge below is
// synchronous (getNowPlaying() returns JSON), so it answers from this cache and asks for a
// refresh in the background.
let nowPlayingSnap = null;
let nowPlayingSupported = ['win32', 'darwin', 'linux'].includes(process.platform);
ipcRenderer.on('desktop:now-playing', (_e, snap) => { nowPlayingSnap = snap; });
function refreshNowPlaying() {
  ipcRenderer.invoke('desktop:now-playing').then((snap) => { nowPlayingSnap = snap; }).catch(() => {});
}
function currentNowPlaying() {
  refreshNowPlaying();
  if (!nowPlayingSnap) return { access: nowPlayingSupported, active: false };
  // Extrapolate a playing track's position from when the snapshot was taken.
  const snap = { ...nowPlayingSnap };
  if (snap.isPlaying && Number.isFinite(snap.positionMs) && snap.capturedAt) {
    snap.positionMs += Math.max(0, Date.now() - snap.capturedAt);
    if (snap.durationMs > 0) snap.positionMs = Math.min(snap.positionMs, snap.durationMs);
  }
  return snap;
}

const appVersion = (process.argv.find((a) => a.startsWith('--lyricwave-version=')) || '').split('=')[1] || '';

// Expose Desktop API
const desktopAPI = {
  isDesktop: true,
  platform: process.platform,
  minimize: () => ipcRenderer.send('desktop:minimize'),
  maximize: () => ipcRenderer.send('desktop:maximize'),
  close: () => ipcRenderer.send('desktop:close'),
  isMaximized: () => ipcRenderer.invoke('desktop:is-maximized'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('desktop:set-always-on-top', flag),
  isAlwaysOnTop: () => ipcRenderer.invoke('desktop:is-always-on-top'),
  toggleMiniPlayer: () => ipcRenderer.invoke('desktop:toggle-mini-player'),
  isMiniPlayer: () => ipcRenderer.invoke('desktop:is-mini-player'),
  setKeepScreenOn: (on) => ipcRenderer.send('desktop:set-keep-screen-on', on),
  openExternal: (url) => ipcRenderer.send('desktop:open-external', url),
  onStateChange: (callback) => {
    ipcRenderer.on('desktop:state-changed', (_e, data) => callback(data));
  },
  /** Identify a Shazam signature from the main process. Resolves to Shazam's raw JSON. */
  shazamRecognize: (signature) => ipcRenderer.invoke('desktop:shazam-recognize', {
    uri: String(signature && signature.uri || ''),
    samplems: Number(signature && signature.samplems) || 0
  }),
  getAppVersionInfo: () => ({
    name: 'LyricWave Desktop',
    version: appVersion,
    platform: process.platform
  })
};

contextBridge.exposeInMainWorld('LyricWaveDesktop', desktopAPI);

// Compatibility bridge for existing Android / native app hooks
contextBridge.exposeInMainWorld('LyricWaveNative', {
  isNativeApp: true,
  platform: 'desktop',
  setKeepScreenOn: (on) => desktopAPI.setKeepScreenOn(on),
  haptic: () => {}, // Desktop doesn't have haptic motors
  setChromeColor: (color, light) => {
    document.documentElement.style.setProperty('--titlebar-bg', String(color));
    document.documentElement.style.setProperty('--titlebar-fg', light ? '#000000' : '#ffffff');
    ipcRenderer.send('desktop:title-bar-color', String(color), Boolean(light));
  },
  getAppVersionInfo: () => JSON.stringify(desktopAPI.getAppVersionInfo()),
  // Media sessions ("Now Playing" source): same contract as the Android shell.
  hasMediaAccess: () => {
    const snap = currentNowPlaying();
    return Boolean(snap.access);
  },
  getNowPlaying: () => JSON.stringify(currentNowPlaying()),
  openMediaAccessSettings: () => {},
  mediaControl: (action, positionMs) => { ipcRenderer.invoke('desktop:media-control', action, positionMs).catch(() => {}); },
  stopNowPlaying: () => ipcRenderer.send('desktop:now-playing-stop')
});

// Title bar: app name, pin and mini window. The system draws minimize / maximize / close beside them.
const svg = (paths) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICON_PIN = svg('<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 15v5"/>');
const ICON_MINI = svg('<rect x="3" y="4.5" width="18" height="15" rx="2"/><rect x="12" y="12" width="6.5" height="5" rx="1"/>');
const ICON_RESTORE = svg('<path d="M14 4h6v6"/><path d="M20 4l-7 7"/><path d="M10 20H4v-6"/><path d="M4 20l7-7"/>');

const TITLEBAR_CSS = `
  .lw-titlebar {
    position: fixed; top: 0; left: 0; right: 0; height: var(--titlebar-h, 38px); z-index: 99999;
    display: flex; align-items: center; gap: 2px; box-sizing: border-box;
    padding-left: ${process.platform === 'darwin' ? '80px' : '14px'};
    /* leave room for the system's own window buttons */
    padding-right: ${process.platform === 'darwin' ? '10px' : 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, calc(100vw - 140px)) + 4px)'};
    background: var(--titlebar-bg, #252526); color: var(--titlebar-fg, #fff);
    font: 600 12px/1 var(--font-ui, system-ui, sans-serif);
    -webkit-app-region: drag; user-select: none;
  }
  .lw-titlebar-name { flex: 1; min-width: 0; opacity: .75; }
  .lw-titlebar button {
    -webkit-app-region: no-drag; display: grid; place-items: center; width: 34px; height: 28px; padding: 0;
    border: 0; border-radius: 6px; background: transparent; color: inherit; opacity: .75; cursor: pointer;
  }
  .lw-titlebar button:hover, .lw-titlebar button:focus-visible { opacity: 1; background: rgba(128, 128, 128, .28); }
  .lw-titlebar button[aria-pressed="true"] { opacity: 1; background: rgba(128, 128, 128, .38); }
  body.is-mini-player { overflow: hidden !important; }
  body.is-mini-player .lw-pin { display: none; }
`;

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.classList.add('is-desktop');
  document.documentElement.setAttribute('data-desktop-platform', process.platform);

  const style = document.createElement('style');
  style.textContent = TITLEBAR_CSS;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.className = 'lw-titlebar';
  const name = document.createElement('span');
  name.className = 'lw-titlebar-name';
  name.textContent = 'LyricWave';
  const makeButton = (cls, icon, label, onClick) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = cls;
    btn.innerHTML = icon;
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.addEventListener('click', onClick);
    return btn;
  };
  const pin = makeButton('lw-pin', ICON_PIN, 'Keep on top (Ctrl+Shift+T)', async () => {
    desktopAPI.setAlwaysOnTop(!(await desktopAPI.isAlwaysOnTop()));
  });
  const mini = makeButton('lw-mini', ICON_MINI, 'Mini window (Ctrl+Shift+M)', () => desktopAPI.toggleMiniPlayer());
  pin.setAttribute('aria-pressed', 'false');
  bar.append(name, pin, mini);
  document.body.prepend(bar);

  const apply = (state) => {
    pin.setAttribute('aria-pressed', state.isAlwaysOnTop ? 'true' : 'false');
    const isMini = Boolean(state.isMiniPlayer);
    document.body.classList.toggle('is-mini-player', isMini);
    mini.innerHTML = isMini ? ICON_RESTORE : ICON_MINI;
    mini.title = isMini ? 'Back to full window (Ctrl+Shift+M)' : 'Mini window (Ctrl+Shift+M)';
    mini.setAttribute('aria-label', mini.title);
  };
  desktopAPI.onStateChange(apply);
  Promise.all([desktopAPI.isAlwaysOnTop(), desktopAPI.isMiniPlayer()])
    .then(([isAlwaysOnTop, isMiniPlayer]) => apply({ isAlwaysOnTop, isMiniPlayer }));
});

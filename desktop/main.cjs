const { app, BrowserWindow, ipcMain, shell, Tray, Menu, globalShortcut, powerSaveBlocker, net, session, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { NowPlayingWatcher } = require('./now-playing.cjs');

// Ensure single instance
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let refreshTrayMenu = () => {};
let powerSaveId = null;
let isMiniPlayer = false;
let normalBounds = null;
let wasAlwaysOnTopBeforeMini = false;
let wasMaximizedBeforeMini = false;

// Window state store
const stateFile = path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  try {
    if (fs.existsSync(stateFile)) {
      return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    }
  } catch {}
  return { width: 1240, height: 820 };
}

/** Saved position, unless that part of the desk is gone (a monitor was unplugged). */
function visibleBounds(state) {
  const size = { width: state.width || 1240, height: state.height || 820 };
  if (!Number.isFinite(state.x) || !Number.isFinite(state.y)) return size;
  const onScreen = screen.getAllDisplays().some(({ workArea: a }) =>
    state.x + 100 < a.x + a.width && state.x + size.width - 100 > a.x && state.y >= a.y - 10 && state.y + 40 < a.y + a.height);
  return onScreen ? { ...size, x: state.x, y: state.y } : size;
}

const TITLEBAR_HEIGHT = 38;
const openInBrowser = (url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); };

function saveWindowState() {
  if (!mainWindow || isMiniPlayer) return;
  try {
    const bounds = mainWindow.getBounds();
    const data = {
      ...bounds,
      isMaximized: mainWindow.isMaximized(),
      isAlwaysOnTop: mainWindow.isAlwaysOnTop()
    };
    fs.writeFileSync(stateFile, JSON.stringify(data, null, 2), 'utf8');
  } catch {}
}

function sendWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('desktop:state-changed', {
    isMaximized: mainWindow.isMaximized(),
    isAlwaysOnTop: mainWindow.isAlwaysOnTop(),
    isMiniPlayer,
    isFullScreen: mainWindow.isFullScreen()
  });
}

function createMainWindow() {
  const state = loadWindowState();

  mainWindow = new BrowserWindow({
    ...visibleBounds(state),
    minWidth: 420,
    minHeight: 520,
    backgroundColor: '#252526',
    // The system draws its own minimize / maximize / close buttons on top of our title bar
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: '#252526', symbolColor: '#ffffff', height: TITLEBAR_HEIGHT } }),
    show: false,
    icon: path.join(__dirname, '..', 'icons', 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--lyricwave-version=${app.getVersion()}`],
      // Crucial for synchronized lyrics: don't freeze timers when window loses focus
      backgroundThrottling: false
    }
  });

  if (state.isAlwaysOnTop) {
    mainWindow.setAlwaysOnTop(true, 'floating');
  }

  // Load the web application root index.html
  mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    if (state.isMaximized && !isMiniPlayer) {
      mainWindow.maximize();
    }
    mainWindow.show();
    sendWindowState();
  });

  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);
  mainWindow.on('enter-full-screen', sendWindowState);
  mainWindow.on('leave-full-screen', sendWindowState);
  mainWindow.on('close', saveWindowState);

  // Open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.split(/[?#]/)[0] === mainWindow.webContents.getURL().split(/[?#]/)[0]) return; // reload
    event.preventDefault();
    openInBrowser(url);
  });

  // Handle second instance invocation
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function createTray() {
  try {
    const iconPath = path.join(__dirname, '..', 'icons', 'icon-192.png');
    if (!fs.existsSync(iconPath)) return;
    tray = new Tray(iconPath);
    tray.setToolTip('LyricWave');

    const updateContextMenu = () => {
      const contextMenu = Menu.buildFromTemplate([
        {
          label: 'Show LyricWave',
          click: () => {
            if (mainWindow) {
              mainWindow.show();
              mainWindow.focus();
            }
          }
        },
        {
          label: 'Always on top',
          type: 'checkbox',
          checked: mainWindow ? mainWindow.isAlwaysOnTop() : false,
          click: (item) => {
            if (mainWindow) {
              mainWindow.setAlwaysOnTop(item.checked, 'floating');
              sendWindowState();
            }
          }
        },
        {
          label: 'Mini window',
          type: 'checkbox',
          checked: isMiniPlayer,
          click: toggleMiniPlayer
        },
        { type: 'separator' },
        {
          label: 'Quit LyricWave',
          click: () => {
            app.isQuitting = true;
            app.quit();
          }
        }
      ]);
      tray.setContextMenu(contextMenu);
    };

    updateContextMenu();
    refreshTrayMenu = updateContextMenu;
    tray.on('click', () => {
      if (!mainWindow) return;
      if (mainWindow.isVisible()) {
        mainWindow.hide();
      } else {
        mainWindow.show();
        mainWindow.focus();
      }
    });

    if (mainWindow) {
      mainWindow.on('always-on-top-changed', updateContextMenu);
    }
  } catch (err) {
    console.warn('Tray init error:', err);
  }
}

function toggleMiniPlayer() {
  if (!mainWindow) return isMiniPlayer;
  isMiniPlayer = !isMiniPlayer;

  if (isMiniPlayer) {
    if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
    wasMaximizedBeforeMini = mainWindow.isMaximized();
    if (wasMaximizedBeforeMini) mainWindow.unmaximize();
    normalBounds = mainWindow.getBounds();
    wasAlwaysOnTopBeforeMini = mainWindow.isAlwaysOnTop();
    mainWindow.setAlwaysOnTop(true, 'floating');
    mainWindow.setMinimumSize(360, 170);
    mainWindow.setSize(520, 230);
  } else {
    mainWindow.setMinimumSize(420, 520);
    if (normalBounds) {
      mainWindow.setBounds(normalBounds);
    } else {
      mainWindow.setSize(1240, 820);
    }
    if (wasMaximizedBeforeMini) mainWindow.maximize();
    mainWindow.setAlwaysOnTop(wasAlwaysOnTopBeforeMini, 'floating');
  }

  sendWindowState();
  refreshTrayMenu();
  return isMiniPlayer;
}

// --- IPC Handlers -----------------------------------------------------------

ipcMain.on('desktop:minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('desktop:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
  sendWindowState();
});

ipcMain.on('desktop:close', () => {
  if (mainWindow) mainWindow.close();
});

// The title bar follows the app's theme
ipcMain.on('desktop:title-bar-color', (_event, color, light) => {
  if (!mainWindow || process.platform === 'darwin' || !/^#[0-9a-f]{6}$/i.test(String(color))) return;
  try {
    mainWindow.setTitleBarOverlay({ color, symbolColor: light ? '#000000' : '#ffffff', height: TITLEBAR_HEIGHT });
    mainWindow.setBackgroundColor(color);
  } catch {}
});

ipcMain.handle('desktop:is-maximized', () => {
  return mainWindow ? mainWindow.isMaximized() : false;
});

ipcMain.handle('desktop:set-always-on-top', (_event, flag) => {
  if (!mainWindow) return false;
  mainWindow.setAlwaysOnTop(Boolean(flag), 'floating');
  sendWindowState();
  return mainWindow.isAlwaysOnTop();
});

ipcMain.handle('desktop:is-always-on-top', () => {
  return mainWindow ? mainWindow.isAlwaysOnTop() : false;
});

ipcMain.handle('desktop:toggle-mini-player', () => {
  return toggleMiniPlayer();
});

ipcMain.handle('desktop:is-mini-player', () => isMiniPlayer);

ipcMain.on('desktop:open-external', (_event, url) => {
  if (typeof url === 'string') openInBrowser(url);
});

ipcMain.on('desktop:set-keep-screen-on', (_event, on) => {
  if (on) {
    if (powerSaveId === null || !powerSaveBlocker.isStarted(powerSaveId)) {
      powerSaveId = powerSaveBlocker.start('prevent-display-sleep');
    }
  } else {
    if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
      powerSaveBlocker.stop(powerSaveId);
      powerSaveId = null;
    }
  }
});

// --- Song recognition: query Shazam straight from the main process -----------
// The renderer fingerprints the audio (shazam-core.js) and hands over only the signature. Asking
// Shazam from here avoids CORS and the web server hop entirely; the URL is built here, never
// taken from the renderer.
let shazamCore = null;
function loadShazamCore() {
  if (!shazamCore) shazamCore = import(pathToFileURL(path.join(__dirname, '..', 'shazam-core.js')).href);
  return shazamCore;
}

ipcMain.handle('desktop:shazam-recognize', async (_event, signature) => {
  const core = await loadShazamCore();
  if (!signature || !core.isValidSignatureUri(signature.uri)) throw new Error('Invalid signature.');
  const samplems = Math.max(0, Math.min(15000, Number(signature.samplems) || 0)) || core.samplemsFromUri(signature.uri);
  const { url, init } = core.buildShazamRequest({ uri: signature.uri, samplems }, {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await net.fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`Shazam answered HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
});

// --- "Now Playing" from the OS media sessions (Windows SMTC / macOS / Linux MPRIS) ---
const nowPlaying = new NowPlayingWatcher({
  onSnapshot: (snap) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('desktop:now-playing', snap);
  }
});

ipcMain.handle('desktop:now-playing-supported', () => NowPlayingWatcher.isSupported());
ipcMain.handle('desktop:now-playing', () => {
  nowPlaying.touch();
  return nowPlaying.snapshot();
});
ipcMain.on('desktop:now-playing-stop', () => nowPlaying.stop());
ipcMain.handle('desktop:media-control', (_event, action, positionMs) => {
  if (!['play', 'pause', 'seek', 'next', 'previous'].includes(action)) return false;
  return nowPlaying.control(action, positionMs);
});

// Only what the app uses: microphone (Listen), copying links, fullscreen, keeping the screen on
const ALLOWED_PERMISSIONS = new Set(['media', 'clipboard-sanitized-write', 'fullscreen', 'screen-wake-lock']);
function setupPermissions() {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const video = permission === 'media' && (details.mediaTypes || []).includes('video');
    callback(ALLOWED_PERMISSIONS.has(permission) && !video);
  });
}

// App Lifecycle
app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  setupPermissions();
  createMainWindow();
  createTray();

  // Register Global Hotkeys
  try {
    globalShortcut.register('CommandOrControl+Shift+T', () => {
      if (mainWindow) {
        const next = !mainWindow.isAlwaysOnTop();
        mainWindow.setAlwaysOnTop(next, 'floating');
        sendWindowState();
      }
    });

    globalShortcut.register('CommandOrControl+Shift+M', () => {
      toggleMiniPlayer();
    });
  } catch (err) {
    console.warn('Global shortcut registration warning:', err);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  nowPlaying.stop();
  if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
    powerSaveBlocker.stop(powerSaveId);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

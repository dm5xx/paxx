'use strict';

// Windows app: runs the Paxx server inside the Electron main process and shows its UI in a window.
// Data: <userData>/data. Closing the window quits app and server. Updates: electron-updater against the public
// GitHub releases (installer + latest.yml from the release procedure), asks before the restart.
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const titlebar = require('./titlebar');
const { createApp } = require('../src/app/App');

const DAY_MS = 24 * 60 * 60 * 1000;
let paxx = null;
let win = null;
let baseUrl = null;
let stopped = false;

function logger(file) {
  return (msg) => {
    const line = `${new Date().toISOString()} ${msg}\n`;
    process.stderr.write(line);
    fs.appendFile(file, line, () => {});
  };
}

async function startServer(log) {
  const dataDir = path.join(app.getPath('userData'), 'data');
  // Normal start: the stored config decides (data/config.json; first start scans the serial ports for
  // SPE amplifiers and writes it). Environment overrides only for special runs: PAXX_AMPLIFIER
  // (simulator | serial | none), PAXX_SERIAL_PORT, PAXX_PGXL_PORT (default 9008 in the config).
  const amplifier = process.env.PAXX_AMPLIFIER || null;
  const pgxlEnv = process.env.PAXX_PGXL_PORT;
  const options = { dataDir, log };
  if (amplifier) options.amplifier = amplifier;
  if (process.env.PAXX_SERIAL_PORT) options.serialPath = process.env.PAXX_SERIAL_PORT;
  if (pgxlEnv !== undefined) options.pgxlPort = pgxlEnv === 'off' || pgxlEnv === '' ? null : Number(pgxlEnv);
  if (process.env.PAXX_PGXL_HOST) options.pgxlHost = process.env.PAXX_PGXL_HOST;
  paxx = createApp(options);
  // a free loopback port per start; the UI port is internal to the app window
  return paxx.start({ port: 0, host: '127.0.0.1' });
}

/** Same origin as the local server (exact origin: "http://127.0.0.1:3000" must not match ":30001"). */
function ownOrigin(url) {
  try {
    return new URL(url).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

/** Links: own pages open in a second app window, other http(s) links in the normal browser, never off-origin. */
function guard(contents) {
  const external = (url) => {
    if (/^https?:\/\//i.test(url) && !ownOrigin(url)) shell.openExternal(url);
  };
  contents.setWindowOpenHandler(({ url }) => {
    if (ownOrigin(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000, height: 800, backgroundColor: '#10141a', autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
        },
      };
    }
    external(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', (child) => guard(child.webContents));
  contents.on('will-navigate', (e, url) => {
    if (!ownOrigin(url)) { e.preventDefault(); external(url); }
  });
}

function openWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, title: 'Paxx', backgroundColor: '#10141a',
    icon: path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'), ...titlebar.windowOptions(),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  guard(win.webContents);
  titlebar.attach(win, { icon: path.join(__dirname, '..', 'build', 'icon.png'), menu: true });
  win.on('closed', () => { win = null; });
  win.loadURL(`${baseUrl}/`);
}

if (process.platform === 'win32') app.setAppUserModelId('io.github.dm5xx.paxx');  // taskbar shows the window icon

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Paxx',
      submenu: [
        { label: 'Open in browser', click: () => shell.openExternal(`${baseUrl}/`) },
        { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }],
    },
  ]));
}

function startUpdater(log) {
  if (!app.isPackaged) return; // `npm run app` from the sources has no app-update.yml
  const { autoUpdater } = require('electron-updater');
  autoUpdater.logger = { info: () => {}, warn: (m) => log(`updater: ${m}`), error: (m) => log(`updater: ${m}`), debug: () => {} };
  autoUpdater.crossOriginHeaders = () => [];
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (e) => log(`updater: ${e.message || e}`));
  autoUpdater.on('update-downloaded', async (info) => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Restart now', 'Later'], defaultId: 1, cancelId: 1, title: 'Update ready',
      message: `Paxx ${info.version} is ready to install.`,
      detail: 'Restarting stops the amplifier connection for a moment. "Later" installs it when you quit Paxx.',
    });
    if (response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.checkForUpdates().catch((e) => log(`updater: ${e.message}`));
  setInterval(() => autoUpdater.checkForUpdates().catch((e) => log(`updater: ${e.message}`)), DAY_MS).unref();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  app.whenReady().then(async () => {
    const log = logger(path.join(app.getPath('userData'), 'paxx.log'));
    try {
      const info = await startServer(log);
      baseUrl = info.url;
      log(`${app.getName()} ${app.getVersion()} listening on ${info.url}`);
    } catch (e) {
      dialog.showErrorBox('Paxx could not start', String(e.stack || e));
      stopped = true;
      app.quit();
      return;
    }
    buildMenu();
    openWindow();
    startUpdater(log);
  });

  app.on('window-all-closed', () => app.quit());

  // stop the server cleanly first, then really quit
  app.on('before-quit', (e) => {
    if (stopped || !paxx) return;
    e.preventDefault();
    stopped = true;
    const force = setTimeout(() => app.exit(0), 8000); // a stuck shutdown must not keep the app alive
    paxx.close().catch(() => {}).finally(() => { clearTimeout(force); app.quit(); });
  });
}

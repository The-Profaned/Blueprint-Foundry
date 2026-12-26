import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { DesktopBridge } from '../src/desktop/bridge';
import { BlueprintFolder } from './blueprints';
import { readInside } from './files';
import { findGame } from './game';

/** Where the build puts this script, the preload script and the page. */
const HERE = join(app.getAppPath(), 'app');
const ORIGIN = 'app://designer';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
const POLICY = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
].join('; ');

// The app works offline and uses none of the extras Chromium would fetch.
app.commandLine.appendSwitch('disable-component-update');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let window: BrowserWindow | undefined;

// Settings ------------------------------------------------------------------------------------

interface Settings {
  artFolder?: string;
}
const settingsFile = () => join(app.getPath('userData'), 'settings.json');
const readSettings = (): Promise<Settings> =>
  readFile(settingsFile(), 'utf8').then(JSON.parse).catch(() => ({}));

// What the page can ask for -------------------------------------------------------------------

function serve(): void {
  const local = process.env.LOCALAPPDATA ?? join(app.getPath('home'), 'AppData', 'Local');
  const folder = new BlueprintFolder(
    join(local, 'FactoryGame', 'Saved', 'SaveGames', 'blueprints'),
    join(app.getPath('userData'), 'backups'),
  );
  const game = findGame();
  let artFolder: string | undefined;

  const bridge: DesktopBridge = {
    async info() {
      const settings = await readSettings();
      return { version: app.getVersion(), gameFolder: await game, artFolder: settings.artFolder };
    },
    listWorlds: () => folder.list(),
    openBlueprint: (world, name) => folder.read(world, name),
    saveBlueprint: (world, files, replace) => folder.save(world, files, replace),
    async chooseArtFolder() {
      const { canceled, filePaths } = await dialog.showOpenDialog(window!, {
        title: 'Choose the folder with models and icons',
        properties: ['openDirectory'],
      });
      if (canceled || !filePaths[0]) return undefined;
      artFolder = filePaths[0];
      await writeFile(settingsFile(), JSON.stringify({ ...(await readSettings()), artFolder }, null, 2));
      return artFolder;
    },
    async readArt(path) {
      artFolder ??= (await readSettings()).artFolder;
      return artFolder === undefined ? undefined : readInside(artFolder, String(path));
    },
  };
  for (const [name, answer] of Object.entries(bridge))
    ipcMain.handle(name, (event, ...args) => {
      if (event.senderFrame?.origin !== ORIGIN) throw new Error('Not allowed');
      return (answer as (...args: unknown[]) => unknown)(...args);
    });

  protocol.handle('app', async (request) => {
    const path = decodeURIComponent(new URL(request.url).pathname).slice(1) || 'index.html';
    const body = await readInside(join(HERE, 'web'), path);
    if (!body) return new Response('Not found', { status: 404 });
    return new Response(body, {
      headers: {
        'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
        'content-security-policy': POLICY,
      },
    });
  });
}

// Window --------------------------------------------------------------------------------------

function openWindow(): void {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#1b2027',
    webPreferences: { preload: join(HERE, 'preload.cjs') },
  });
  window.once('ready-to-show', () => {
    window?.maximize();
    window?.show();
  });
  window.on('closed', () => (window = undefined));

  const { webContents } = window;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event) => event.preventDefault());
  // The page objects to closing while there are unsaved changes. A browser asks by itself.
  webContents.on('will-prevent-unload', (event) => {
    const answer = dialog.showMessageBoxSync(window!, {
      type: 'warning',
      message: 'Close without saving?',
      detail: 'Your latest changes to this blueprint will be lost.',
      buttons: ['Close without saving', 'Keep editing'],
      defaultId: 1,
      cancelId: 1,
    });
    if (answer === 0) event.preventDefault();
  });
  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') window?.setFullScreen(!window.isFullScreen());
    else if (input.key === 'F12' && !app.isPackaged) webContents.toggleDevTools();
    else return;
    event.preventDefault();
  });
  void window.loadURL(`${ORIGIN}/index.html`);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(() => {
    // The default menu's shortcuts, such as reload and close, would get in the way of the editor.
    Menu.setApplicationMenu(null);
    // Stops the spell checker from downloading dictionaries.
    session.defaultSession.setSpellCheckerEnabled(false);
    // Build mode captures the mouse. Nothing else needs a permission.
    session.defaultSession.setPermissionRequestHandler((_contents, permission, answer) =>
      answer(permission === 'pointerLock' || permission === 'fullscreen'),
    );
    serve();
    openWindow();
  });
}

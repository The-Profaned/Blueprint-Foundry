// Installs the packaged app on Windows, opens a blueprint from a stand-in game folder, saves it
// back, and uninstalls. Run after `npm run package`, on a computer without the app installed.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';

const installer = readdirSync('release').find((file) => /Setup.*\.exe$/.test(file));
const folder = join(process.env.LOCALAPPDATA, 'Programs', 'satisfactory-blueprint-designer-desktop');
if (existsSync(folder)) throw new Error(`The app is already installed in ${folder}`);
execFileSync(join('release', installer), ['/S'], { stdio: 'inherit' });

const local = mkdtempSync(join(tmpdir(), 'designer-'));
const world = join(local, 'FactoryGame', 'Saved', 'SaveGames', 'blueprints', 'Test World');
cpSync('../src/blueprint/fixtures', world, { recursive: true });

const app = await _electron.launch({
  executablePath: join(folder, 'Blueprint Designer.exe'),
  args: [`--user-data-dir=${join(local, 'settings')}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  env: { ...process.env, LOCALAPPDATA: local },
});
const page = await app.firstWindow();
await page.click('#own-list button:has-text("2-3 Balancer")');
await page.screenshot({ path: 'release/smoke.png' });
await page.click('#save');
await page.waitForSelector('#message:has-text("Saved")');
for (const kind of ['sbp', 'sbpcfg'])
  if (!existsSync(join(world, `2-3 Balancer (edited).${kind}`))) throw new Error(`No .${kind} was saved`);
await app.close();

execFileSync(join(folder, 'Uninstall Blueprint Designer.exe'), ['/S']);
console.log('Installed, opened, saved and closed.');

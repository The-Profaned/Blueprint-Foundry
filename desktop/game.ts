import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const STEAM_APP_ID = '526870';

/** The library folders in Steam's libraryfolders.vdf. */
export const steamLibraries = (vdf: string): string[] =>
  [...vdf.matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]!.replace(/\\(.)/g, '$1'));

/** The game's folder name in Steam's appmanifest file. */
export const steamInstallDir = (manifest: string): string | undefined =>
  /"installdir"\s+"([^"]+)"/.exec(manifest)?.[1];

/** The install folder in one of the Epic launcher's .item files, if it is for Satisfactory. */
export function epicInstallFolder(item: string): string | undefined {
  try {
    const { DisplayName, InstallLocation } = JSON.parse(item);
    if (typeof DisplayName !== 'string' || typeof InstallLocation !== 'string') return undefined;
    return /^satisfactory\b/i.test(DisplayName) ? InstallLocation : undefined;
  } catch {
    return undefined;
  }
}

const readText = (path: string) => readFile(path, 'utf8').catch(() => undefined);

async function steamFolder(): Promise<string | undefined> {
  const query = await promisify(execFile)('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], {
    windowsHide: true,
  }).catch(() => undefined);
  return /SteamPath\s+REG_SZ\s+(.+)/.exec(query?.stdout ?? '')?.[1]?.trim();
}

async function* candidates(): AsyncGenerator<string> {
  const steam = await steamFolder();
  if (steam) {
    const vdf = await readText(join(steam, 'steamapps', 'libraryfolders.vdf'));
    for (const library of new Set([steam, ...steamLibraries(vdf ?? '')])) {
      const manifest = await readText(join(library, 'steamapps', `appmanifest_${STEAM_APP_ID}.acf`));
      const folder = manifest && steamInstallDir(manifest);
      if (folder) yield join(library, 'steamapps', 'common', folder);
    }
  }
  const epic = join(process.env.PROGRAMDATA ?? 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  for (const file of await readdir(epic).catch(() => [])) {
    const folder = file.endsWith('.item') && epicInstallFolder((await readText(join(epic, file))) ?? '');
    if (folder) yield folder;
  }
}

/** Where Satisfactory is installed, from Steam or the Epic launcher. */
export async function findGame(): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined;
  for await (const folder of candidates())
    if (await stat(join(folder, 'FactoryGame')).then((info) => info.isDirectory(), () => false)) return folder;
  return undefined;
}

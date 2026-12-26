import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BlueprintFolder, isPlainName } from './blueprints';
import { readInside } from './files';
import { epicInstallFolder, steamInstallDir, steamLibraries } from './game';

const bytes = (text: string) => new TextEncoder().encode(text);
const files = (name: string, text: string) => ({ name, sbp: bytes(text), sbpcfg: bytes(`${text} cfg`) });

let root: string;
let game: string;
let backups: string;
let folder: BlueprintFolder;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'desktop-'));
  game = join(root, 'blueprints');
  backups = join(root, 'backups');
  await mkdir(join(game, 'My World'), { recursive: true });
  folder = new BlueprintFolder(game, backups);
});
afterEach(() => rm(root, { recursive: true }));

describe('the game folder', () => {
  it('lists worlds and only blueprints that have both files', async () => {
    await folder.save('My World', files('Smelter', 'a'), 'never');
    await writeFile(join(game, 'My World', 'Half.sbp'), 'x');
    const worlds = await folder.list();
    expect(worlds.map((world) => [world.name, world.blueprints.map(({ name }) => name)])).toEqual([
      ['My World', ['Smelter']],
    ]);
  });

  it('is empty when the game has not made it yet', async () => {
    expect(await new BlueprintFolder(join(root, 'nowhere'), backups).list()).toEqual([]);
  });

  it('reads back what it saved', async () => {
    expect(await folder.save('My World', files('Smelter', 'a'), 'never')).toMatchObject({ name: 'Smelter' });
    const read = await folder.read('My World', 'Smelter');
    expect([Buffer.from(read.sbp).toString(), Buffer.from(read.sbpcfg).toString()]).toEqual(['a', 'a cfg']);
    expect(await readdir(join(game, 'My World'))).toHaveLength(2);
  });

  it('leaves an existing blueprint alone unless told to replace it', async () => {
    await folder.save('My World', files('Smelter', 'old'), 'never');
    expect(await folder.save('My World', files('Smelter', 'new'), 'never')).toBe('exists');
    expect(await readFile(join(game, 'My World', 'Smelter.sbp'), 'utf8')).toBe('old');
  });

  it('backs up the old files before replacing them', async () => {
    await folder.save('My World', files('Smelter', 'old'), 'never');
    expect(await folder.save('My World', files('Smelter', 'new'), 'always')).toMatchObject({ name: 'Smelter' });
    expect(await readFile(join(game, 'My World', 'Smelter.sbp'), 'utf8')).toBe('new');
    const [stamp] = await readdir(join(backups, 'My World', 'Smelter'));
    const backup = join(backups, 'My World', 'Smelter', stamp!);
    expect(await readFile(join(backup, 'Smelter.sbp'), 'utf8')).toBe('old');
    expect(await readFile(join(backup, 'Smelter.sbpcfg'), 'utf8')).toBe('old cfg');
  });

  it("replaces its own last save only while nobody else has changed it", async () => {
    const saved = await folder.save('My World', files('Smelter', 'one'), 'never');
    if (typeof saved === 'string') throw new Error('Nothing was there yet');
    const again = await folder.save('My World', files('Smelter', 'two'), saved);
    if (typeof again === 'string') throw new Error('Nobody else changed it');
    await utimes(join(game, 'My World', 'Smelter.sbp'), new Date(), new Date(again.modified + 5000));
    expect(await folder.save('My World', files('Smelter', 'three'), again)).toBe('exists');
    expect(await readFile(join(game, 'My World', 'Smelter.sbp'), 'utf8')).toBe('two');
  });

  it('refuses a name that makes the path too long for Windows programs', async () => {
    const room = 259 - join(game, 'My World', '.sbpcfg').length;
    const fits = 'x'.repeat(room);
    expect(await folder.save('My World', files(fits, 'a'), 'never')).toMatchObject({ name: fits });
    expect(await folder.save('My World', files(`${fits}x`, 'a'), 'never')).toBe('tooLong');
  });

  it('changes neither file when one of them cannot be written', async () => {
    await writeFile(join(game, 'My World', 'Smelter.sbp'), 'old');
    // A folder in the way makes the second rename fail.
    await mkdir(join(game, 'My World', 'Smelter.sbpcfg', 'x'), { recursive: true });
    await expect(folder.save('My World', files('Smelter', 'new'), 'always')).rejects.toThrow();
    expect(await readFile(join(game, 'My World', 'Smelter.sbp'), 'utf8')).toBe('old');
  });

  it('refuses names that lead elsewhere or that Windows does not accept', async () => {
    for (const name of ['..', '.', 'a/b', 'a\\b', 'C:x', 'con', 'NUL.txt', 'end.', 'end ', '', 'a\0'])
      expect(isPlainName(name), name).toBe(false);
    for (const name of ['Refinery pair', 'Smelter row', 'a.b', 'Fabrik Süd', 'console'])
      expect(isPlainName(name), name).toBe(true);
    await expect(folder.save('..', files('x', 'x'), 'never')).rejects.toThrow();
    await expect(folder.read('My World', '../secret')).rejects.toThrow();
  });
});

describe('the models folder', () => {
  it('reads files inside it and nothing outside', async () => {
    const art = join(root, 'art');
    await mkdir(join(art, 'icons'), { recursive: true });
    await writeFile(join(art, 'icons', 'a.png'), 'icon');
    await writeFile(join(root, 'secret'), 'secret');
    await symlink(join(root, 'secret'), join(art, 'link'));
    expect(Buffer.from((await readInside(art, 'icons/a.png'))!).toString()).toBe('icon');
    for (const path of ['missing', '../secret', join(root, 'secret'), 'link', 'icons', ''])
      expect(await readInside(art, path), path).toBeUndefined();
  });
});

describe('finding the game', () => {
  it('reads the Steam files', () => {
    const vdf = '"libraryfolders"\n{\n"0"\n{\n"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n}\n"1"\n{\n"path"\t\t"D:\\\\SteamLibrary"\n}\n}';
    expect(steamLibraries(vdf)).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
    expect(steamInstallDir('"AppState"\n{\n"appid"\t"526870"\n"installdir"\t\t"Satisfactory"\n}')).toBe('Satisfactory');
  });

  it('reads the Epic files', () => {
    expect(epicInstallFolder('{"DisplayName":"Satisfactory","InstallLocation":"D:\\\\Epic\\\\SatisfactoryEarlyAccess"}'))
      .toBe('D:\\Epic\\SatisfactoryEarlyAccess');
    expect(epicInstallFolder('{"DisplayName":"Other","InstallLocation":"D:\\\\x"}')).toBeUndefined();
    expect(epicInstallFolder('broken')).toBeUndefined();
  });
});

import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { catalog as allParts } from '../../src/catalog';
import { menuCatalog } from './screens';
import { Session, type Reply, type Request } from './session';

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');

let root: string;
let session: Session;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-screens-'));
  await mkdir(join(root, 'game', 'My world'), { recursive: true });
  for (const file of await readdir(FIXTURES)) await copyFile(join(FIXTURES, file), join(root, 'game', 'My world', file));
  session = new Session(join(root, 'backups'), join(root, 'game'));
});
afterEach(() => rm(root, { recursive: true }));

async function ask<K extends Reply['is']>(is: K, request: Request): Promise<Extract<Reply, { is: K }>> {
  const reply = await session.handle(request);
  expect(reply.is).toBe(is);
  return reply as Extract<Reply, { is: K }>;
}
const open = (name: string) => ask('opened', { do: 'open', path: join(root, 'game', 'My world', `${name}.sbp`) });

describe('the screens', () => {
  it('lists every part once, in the order of the game, with names for all it costs', async () => {
    const { categories, parts, items } = await ask('catalog', { do: 'catalog' });
    expect(categories.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Production', 'Power', 'Logistics', 'Foundations', 'Walls', 'Architecture']),
    );
    expect(categories.map(({ name }) => name)).not.toContain('Cheats');
    const listed = categories.flatMap(({ groups }) => groups.flatMap((group) => group.parts));
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.sort()).toEqual(Object.keys(parts).sort());
    for (const { cost } of Object.values(parts)) for (const { itemPath } of cost) expect(items[itemPath]?.name).toBeTruthy();
    const production = categories.find(({ name }) => name === 'Production')!;
    expect(production.groups[0]!.name).toBe('Manufacturers');
    expect(parts[production.groups[0]!.parts[0]!]!.name).toBe('Constructor');
  });

  it('shows one tile for each shape once a material is chosen', () => {
    const catalog = menuCatalog(allParts.all().map(({ typePath }) => typePath));
    const floors = catalog.categories.find(({ name }) => name === 'Foundations')!.groups[0]!;
    expect(floors.materials.length).toBe(5);
    for (const material of floors.materials) {
      const names = floors.parts.filter((type) => catalog.parts[type]!.material === material).map((type) => catalog.parts[type]!.name);
      expect(names.length).toBeGreaterThan(0);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('has a material for every part of a group that comes in materials', () => {
    const { categories, parts } = menuCatalog(allParts.all().map(({ typePath }) => typePath));
    const groups = categories.flatMap((category) => category.groups).filter(({ materials }) => materials.length > 0);
    const without = groups.flatMap((group) => group.parts.filter((type) => !parts[type]!.material));
    // The only one that the game's own lists of materials leave out.
    expect(without.map((type) => type.split('.').pop())).toEqual(['Build_Gate_Automated_8x4_C']);
  });

  it('lists the blueprints of each world, also one with broken settings', async () => {
    await writeFile(join(root, 'game', 'My world', '2-3 Balancer.sbpcfg'), 'x');
    const { worlds } = await ask('worlds', { do: 'worlds' });
    expect(worlds.map(({ name }) => name)).toEqual(['My world']);
    const { blueprints } = worlds[0]!;
    expect(blueprints.length).toBe((await readdir(FIXTURES)).filter((file) => file.endsWith('.sbp')).length);
    expect(blueprints.find(({ name }) => name === '2-3 Balancer')!.icon).toBeUndefined();
    const other = blueprints.find(({ name }) => name === '2Belt Platform')!;
    expect(other.icon).toMatch(/^\/Game\//);
    await ask('opened', { do: 'open', path: other.path });
  });

  it('lists them by name, letter by letter', async () => {
    const world = join(root, 'game', 'Sorted');
    await mkdir(world);
    for (const name of ['z2', 'B', 'z10', 'a']) for (const kind of ['sbp', 'sbpcfg']) await copyFile(join(FIXTURES, `2Belt Platform.${kind}`), join(world, `${name}.${kind}`));
    const { worlds } = await ask('worlds', { do: 'worlds' });
    expect(worlds.find(({ name }) => name === 'Sorted')!.blueprints.map(({ name }) => name)).toEqual(['a', 'B', 'z10', 'z2']);
  });

  it('goes from a saved blueprint to the next one of its subcategory that fits', async () => {
    const world = join(root, 'game', 'My world');
    const at = (name: string) => join(world, `${name}.sbp`);
    await ask('worlds', { do: 'sort', world: 'My world', add: true });
    const [category] = (await ask('worlds', { do: 'worlds' })).worlds[0]!.categories;
    const { added } = await ask('worlds', { do: 'sort', world: 'My world', id: category!.id, add: true });
    // The second is from a larger designer than the open one.
    const names = ['2-3 Balancer', 'Double rail', '2Belt Platform'];
    for (const blueprint of names) await ask('worlds', { do: 'sort', world: 'My world', id: added!, blueprint });
    await ask('opened', { do: 'new', mark: 1 });
    const from = async (name: string) => {
      const { blueprints, next } = await ask('beside', { do: 'beside', path: at(name).replaceAll('\\', '/') });
      return [blueprints.map((each) => each.name), next && basename(next, '.sbp')];
    };
    const inOrder = ['2-3 Balancer', '2Belt Platform', 'Double rail'];
    expect(await from('2-3 Balancer')).toEqual([inOrder, '2Belt Platform']);
    expect(await from('2Belt Platform')).toEqual([inOrder, '2-3 Balancer']);
    // What isn't sorted stays among itself, and one that is gone has nothing beside it.
    expect((await from('Smelter row'))[0]).not.toContain('2-3 Balancer');
    expect(await from('gone')).toEqual([[], undefined]);
  });

  it('starts an empty blueprint, and saves the settings it is given', async () => {
    expect(await ask('opened', { do: 'new', mark: 2 })).toMatchObject({ room: [4000, 4000, 4000], added: [] });
    expect(await ask('about', { do: 'about' })).toMatchObject({ parts: 0, cost: [], isChanged: false, mark: 2 });
    const changes = { description: 'Two lines', iconId: 6, color: { r: 0.5, g: 0.25, b: 1, a: 1 }, mark: 3 };
    expect(await ask('about', { do: 'settings', ...changes })).toMatchObject({ ...changes, room: [4800, 4800, 4800], isChanged: true });
    const path = join(root, 'game', 'My world', 'Fresh.sbp');
    await expect(session.handle({ do: 'save', path })).rejects.toThrow('no parts');
    await ask('aimed', { do: 'aim', type: '/Game/FactoryGame/Buildable/Building/Foundation/Build_Foundation_8x1_01.Build_Foundation_8x1_01_C', turns: 0, point: [0, 0, 0] });
    await ask('changed', { do: 'place' });
    await ask('saved', { do: 'save', path });
    expect((await ask('about', { do: 'about' })).isChanged).toBe(false);
    expect(await ask('opened', { do: 'open', path })).toMatchObject({ name: 'Fresh' });
    expect(await ask('about', { do: 'about' })).toMatchObject({ name: 'Fresh', ...changes });
  });

  it('remembers the name for a new blueprint until it is saved, and renames no other', async () => {
    await ask('opened', { do: 'new', mark: 1 });
    expect(await ask('about', { do: 'settings', name: 'Soon' })).toMatchObject({ name: 'Soon', isChanged: false });
    await open('2-3 Balancer');
    expect(await ask('about', { do: 'settings', name: 'Soon' })).toMatchObject({ name: '2-3 Balancer', isChanged: false });
  });

  it('counts the cost, and leaves the blueprint alone when no setting changes', async () => {
    await open('2-3 Balancer');
    const about = await ask('about', { do: 'about' });
    expect(about.parts).toBeGreaterThan(0);
    expect(about.cost.length).toBeGreaterThan(0);
    const { description, iconId, color, mark } = about;
    expect((await ask('about', { do: 'settings', description, iconId, color, mark })).isChanged).toBe(false);
  });
});


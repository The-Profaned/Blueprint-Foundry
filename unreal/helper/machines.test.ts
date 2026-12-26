import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createBlueprint } from '../../src/blueprint/create';
import { blueprintIO } from '../../src/blueprint/io';
import { newPart } from '../../src/blueprint/parts';
import { withStops } from '../../src/editor/elevators';
import { Session, type Reply, type Request } from './session';

const SIGN = '/Game/FactoryGame/Buildable/Factory/SignDigital/Build_StandaloneWidgetSign_Square.Build_StandaloneWidgetSign_Square_C';
const SPLITTER = '/Game/FactoryGame/Buildable/Factory/CA_SplitterProgrammable/Build_ConveyorAttachmentSplitterProgrammable.Build_ConveyorAttachmentSplitterProgrammable_C';
const VALVE = '/Game/FactoryGame/Buildable/Factory/PipeValve/Build_Valve.Build_Valve_C';
const PANEL = '/Game/FactoryGame/Buildable/Factory/LightsControlPanel/Build_LightsControlPanel.Build_LightsControlPanel_C';
const CEILING = '/Game/FactoryGame/Buildable/Factory/CeilingLight/Build_CeilingLight.Build_CeilingLight_C';
const PLATE = '/Game/FactoryGame/Resource/Parts/IronPlate/Desc_IronPlate.Desc_IronPlate_C';

let root: string;
let session: Session;
let ids: Record<string, string>;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-machines-'));
  session = new Session(join(root, 'backups'));
  const parts = [SIGN, SPLITTER, VALVE, PANEL, CEILING].map((type) => newPart(type)!);
  ids = Object.fromEntries(parts.map(({ part }) => [part.typePath, part.instanceName]));
  const { sbp, sbpcfg } = blueprintIO.write({ ...createBlueprint('Set', 1), objects: parts.flatMap(({ part, components }) => [part, ...components]) });
  await writeFile(join(root, 'Set.sbp'), sbp);
  await writeFile(join(root, 'Set.sbpcfg'), sbpcfg);
  await ask('opened', { do: 'open', path: join(root, 'Set.sbp') });
});
afterEach(() => rm(root, { recursive: true }));

async function ask<K extends Reply['is']>(is: K, request: Request): Promise<Extract<Reply, { is: K }>> {
  const reply = await session.handle(request);
  expect(reply.is).toBe(is);
  return reply as Extract<Reply, { is: K }>;
}

it('changes a sign, saves it and takes it back', async () => {
  const id = ids[SIGN]!;
  const { sign, splitter } = await ask('machine', { do: 'machine', id });
  expect(splitter).toBeNull();
  expect(sign!.layouts.map((layout) => layout.id)).toContain(sign!.layout);
  const change = { texts: { Name: 'Ä "B"\nC' }, background: [0, 8, 10, 1], glow: 3 };
  expect(await ask('changed', { do: 'sign', ids: [id], ...change })).toMatchObject({ done: 'Changed 1 sign.', selected: [id], added: [{ id, sign: { glow: 3 } }] });
  await ask('saved', { do: 'save', path: join(root, 'Again.sbp') });
  await ask('changed', { do: 'undo' });
  expect((await ask('machine', { do: 'machine', id })).sign).toEqual(sign);
  await ask('opened', { do: 'open', path: join(root, 'Again.sbp') });
  expect((await ask('machine', { do: 'machine', id })).sign).toEqual({ ...sign, ...change, texts: { ...sign!.texts, ...change.texts } });
});

it('changes what a splitter lets through', async () => {
  const id = ids[SPLITTER]!;
  const { rules } = await ask('catalog', { do: 'catalog' });
  const items = [rules[3]!.path, PLATE];
  expect(await ask('changed', { do: 'splitter', ids: [id], output: 2, items })).toMatchObject({ done: 'Changed 1 splitter.' });
  await ask('saved', { do: 'save', path: join(root, 'Again.sbp') });
  await ask('opened', { do: 'open', path: join(root, 'Again.sbp') });
  expect((await ask('machine', { do: 'machine', id })).splitter).toEqual({
    isProgrammable: true,
    outputs: [{ output: 2, side: 'Left', items }, { output: 0, side: 'Center', items: [rules[0]!.path] }, { output: 1, side: 'Right', items: [] }],
  });
});

it('changes the floors of an elevator and its music', async () => {
  const [elevator, low, high] = ['Elevator', 'ElevatorFloorStop', 'ElevatorFloorStop'].map((name) => newPart(`/Game/FactoryGame/Buildable/Factory/Elevator/Build_${name}.Build_${name}_C`)!);
  high!.part.instanceName += '1';
  high!.part.transform = { ...high!.part.transform, translation: { ...high!.part.transform.translation, z: high!.part.transform.translation.z + 1200 } };
  const [id, first, second] = [elevator!, low!, high!].map(({ part }) => part.instanceName) as [string, string, string];
  const start = { ...createBlueprint('Floors', 1), objects: [...[elevator!, low!].flatMap(({ part, components }) => [part, ...components]), high!.part] };
  const { sbp, sbpcfg } = blueprintIO.write(withStops(start, id, [first, second]));
  await writeFile(join(root, 'Floors.sbp'), sbp);
  await writeFile(join(root, 'Floors.sbpcfg'), sbpcfg);
  await ask('opened', { do: 'open', path: join(root, 'Floors.sbp') });

  const floors = [{ id: first, name: '0m', icon: -1, color: [1, 1, 1, 1] }, { id: second, name: '12m', icon: -1, color: [1, 1, 1, 1] }];
  const before = await ask('machine', { do: 'machine', id: second });
  expect(before.elevator).toMatchObject({ id, song: 0, floors });
  expect(before.elevator!.songs).toContainEqual({ id: 11, name: 'No music' });
  expect(await ask('changed', { do: 'elevator', id, floor: { id: second, name: 'Roof' } })).toMatchObject({ done: 'Changed the elevator.' });
  expect(await ask('changed', { do: 'elevator', id, floor: { id: second, name: 'Roof' } })).toMatchObject({ done: '' });
  await ask('changed', { do: 'elevator', id, song: 11 });
  expect((await ask('machine', { do: 'machine', id: first })).elevator).toMatchObject({ song: 11, floors: [floors[0], { ...floors[1], name: 'Roof' }] });
  await ask('changed', { do: 'undo' });
  await ask('changed', { do: 'undo' });
  expect((await ask('machine', { do: 'machine', id })).elevator).toEqual(before.elevator);
});

it('sets a valve', async () => {
  const id = ids[VALVE]!;
  expect((await ask('machine', { do: 'machine', id })).options).toEqual({ flow: 600 });
  expect(await ask('changed', { do: 'options', ids: [id], flow: 120.5, isOn: true })).toMatchObject({ done: 'Changed 1 part.' });
  await ask('saved', { do: 'save', path: join(root, 'Again.sbp') });
  await ask('opened', { do: 'open', path: join(root, 'Again.sbp') });
  expect((await ask('machine', { do: 'machine', id })).options).toEqual({ flow: 120.5 });
});

it('sets a light panel, but not a light that only has one of those', async () => {
  const id = ids[PANEL]!;
  expect((await ask('machine', { do: 'machine', id: ids[CEILING]! })).options).toBeNull();
  await ask('changed', { do: 'options', ids: [id], isOn: false, intensity: 40 });
  expect((await ask('machine', { do: 'machine', id })).options).toEqual({ isOn: false, color: 0, intensity: 40, isNightOnly: false, lights: 0 });
});

it('copies the settings of a part to another', async () => {
  const id = ids[SPLITTER]!;
  expect(await ask('machine', { do: 'machine', id })).toMatchObject({ canCopy: true, canPaste: false });
  expect(await ask('machine', { do: 'machine', id: ids[VALVE]! })).toMatchObject({ canCopy: false, canPaste: false });
  await expect(session.handle({ do: 'paste', ids: [id] })).rejects.toThrow('Nothing was copied for Programmable Splitter yet.');
  const { rules } = await ask('catalog', { do: 'catalog' });
  await ask('changed', { do: 'splitter', ids: [id], output: 2, items: [rules[3]!.path, PLATE] });
  const { splitter } = await ask('machine', { do: 'machine', id });
  expect(await ask('copied', { do: 'copy', id })).toEqual({ is: 'copied', message: 'Copied the settings of Programmable Splitter.' });
  await ask('changed', { do: 'undo' });
  expect(await ask('changed', { do: 'paste', ids: [id] })).toMatchObject({ message: 'Pasted the settings to Programmable Splitter.' });
  expect(await ask('machine', { do: 'machine', id })).toMatchObject({ splitter, canPaste: true });
});

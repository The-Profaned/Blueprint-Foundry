import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../../src/blueprint/io';
import { yaw } from '../../src/editor/math';
import type { Shapes } from './host';
import { Looks } from './look';

const NAME = join(import.meta.dirname, '../../src/blueprint/fixtures/2-3 Balancer');
const belt = async () => {
  const blueprint = blueprintIO.read({ name: '', sbp: await readFile(`${NAME}.sbp`), sbpcfg: await readFile(`${NAME}.sbpcfg`) });
  return getParts(blueprint).find(({ properties }) => properties.mSplineData)!;
};

/** The head of a glb whose only mesh reaches this many metres along X, once its node has doubled it. */
function glb(reach: number): Buffer {
  const json = Buffer.from(JSON.stringify({
    nodes: [{ mesh: 0, matrix: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ min: [0, 0, 0], max: [reach / 2, 1, 1] }],
  }));
  const head = Buffer.alloc(20);
  head.writeUInt32LE(json.length, 12);
  return Buffer.concat([head, json]);
}

let folder: string;
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'unreal-looks-')); });
afterEach(() => rm(folder, { recursive: true }));

it('bends copies of the model along a belt, end to end', async () => {
  const part = await belt();
  await writeFile(join(folder, 'belt.glb'), glb(0.5));
  await writeFile(join(folder, 'parts.json'), JSON.stringify({ [part.typePath]: { model: 'belt.glb' } }));
  const { pieces } = new Looks(folder).placed(part, {});
  expect(pieces!.length).toBeGreaterThan(1);
  const bends = pieces!.map((piece) => ('bend' in piece ? piece.bend : []));
  for (const bend of bends) expect(bend).toHaveLength(15);
  bends.slice(1).forEach((bend, i) => expect(bend.slice(0, 3)).toEqual(bends[i]!.slice(6, 9)));
});

it('sends a plain shape without a models folder', async () => {
  const shapes: Shapes = {};
  const placed = new Looks().placed(await belt(), shapes);
  expect(placed.pieces).toBeUndefined();
  expect(shapes[placed.shape]!.length).toBeGreaterThan(0);
});

it('writes a switch its name, and the floors of an elevator over their doors', async () => {
  const labels = async (name: string, properties: object, find?: (id: string) => any) =>
    new Looks().placed({ ...(await belt()), transform: at(1000, 0, 90), typePath: `/Game/X/${name}.${name}_C`, properties } as never, {}, find).labels;
  const at = (x: number, z: number, degrees: number) => ({ translation: { x, y: 0, z }, rotation: yaw(degrees), scale3d: { x: 1, y: 1, z: 1 } });
  expect(await labels('Build_PowerSwitch', {})).toBeUndefined();
  const mBuildingTag = { value: 'Oil' };
  expect((await labels('Build_PowerSwitch', { mHasBuildingTag: { value: true }, mBuildingTag }))?.map(({ text }) => text)).toEqual(['Oil', 'Oil']);
  expect(await labels('Build_PowerSwitch', { mBuildingTag })).toBeUndefined();
  const mFloorStopInfos = { values: [{ properties: { FloorStop: { value: { pathName: 'top' } }, FloorName: { value: '16m' } } }] };
  const names = await labels('Build_Elevator', { mFloorStopInfos }, (id) => id === 'top' && { transform: at(1000, 1600, 180) });
  expect(names).toEqual([
    { text: '16m', at: [expect.closeTo(0), 398.378, 1935, 90], size: [220, 30] },
    { text: '16m', at: [expect.closeTo(0), 370, 1935, 270], size: [220, 30] },
  ]);
  expect(await labels('Build_Elevator', { mFloorStopInfos })).toBeUndefined();
});

it('gives the cabin a button for each floor, and lights the one it is at', async () => {
  const at = (z: number) => ({ translation: { x: 0, y: 0, z }, rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } });
  const floor = (pathName: string, icon: number) => ({ properties: { FloorStop: { value: { pathName } }, IconID: { value: icon }, FloorName: { value: `F${icon}` }, IconColor: { value: { r: 1, g: 0, b: 0, a: 1 } } } });
  const values = Array.from({ length: 6 }, (_, i) => floor(`${i * 500}`, i));
  const part = { ...(await belt()), transform: at(0), typePath: '/Game/X/Build_Elevator.Build_Elevator_C', properties: { mFloorStopInfos: { values }, mHeightOfCabin: { value: 500 } } };
  const buttons = new Looks().placed(part as never, {}, (id) => ({ instanceName: id, transform: at(Number(id)) }) as never).buttons!;
  expect(buttons.map(({ light }) => light[1])).toEqual([0.2, 1, 0.2, 0.2, 0.2, 0.2]);
  expect(buttons[5]).toMatchObject({ icon: 5, color: [1, 0, 0], stop: '2500', height: 2500, name: 'F5' });
  // Right along the board, then up and a little back.
  const gap = (to: number) => buttons[to]!.at.slice(0, 3).map((value, axis) => value - buttons[0]!.at[axis]!);
  expect(gap(1)).toEqual([9.8995, -9.8995, 0].map((value) => expect.closeTo(value, 3)));
  expect(gap(5)).toEqual([-1.7190, -1.7190, 13.7873].map((value) => expect.closeTo(value, 3)));
});

it('points the sign of a railway switch at its track, and leaves it blank for one that no switch can have now', async () => {
  const control = { ...(await belt()), typePath: '/Game/X/Build_RailroadSwitchControl.Build_RailroadSwitchControl_C' };
  const state = (count: number, position: number) => {
    const values = Array.from({ length: count }, (_, i) => ({ pathName: `track${i}.TrackConnection0` }));
    const properties = { mConnectedComponents: { values }, mSwitchPosition: { value: position } };
    return new Looks().placed({ ...control, properties: { mControlledConnection: { value: { pathName: 'from.TrackConnection1' } } } } as never, {},
      (instanceName) => (instanceName === 'from.TrackConnection1' ? { instanceName, properties } : undefined) as never).state;
  };
  expect([state(2, 0), state(2, 1)]).toEqual([[2], [3]]);
  expect([state(3, 0), state(3, 1), state(3, 2)]).toEqual([[2], [1], [3]]);
  expect([state(1, 0), state(4, 1)]).toEqual([undefined, undefined]);
});

it('turns a lamp or a jump pad to its angle, and one without to the usual angle', async () => {
  const turn = async (name: string, properties: object) =>
    new Looks().placed({ ...(await belt()), typePath: `/Game/X/${name}.${name}_C`, properties } as never, {}).turn;
  expect(await turn('Build_FloodlightPole', {})).toEqual([50, 0, 0]);
  expect(await turn('Build_FloodlightWall', { mFixtureAngle: { value: 75 } })).toEqual([75, 0, 0]);
  expect(await turn('Build_PowerSwitch', { mIsSwitchOn: { value: true } })).toBeUndefined();
  expect(await turn('Build_PriorityPowerSwitch', {})).toEqual([0, 0, -155]);
  expect(await turn('Build_JumpPadAdjustable', { mLaunchAngle: { value: 90 } })).toEqual([0, 0, 0]);
  expect(await turn('Build_JumpPadAdjustable', { mLaunchAngle: { value: 0 } })).toEqual([0, 0, 90]);
  expect(await turn('Build_Wall_8x4_01', {})).toBeUndefined();
});

it('tells what a door, a valve or a priority merger is set to, and nothing for a new one', async () => {
  const placed = async (name: string, properties: object) =>
    new Looks().placed({ ...(await belt()), typePath: `/Game/X/${name}.${name}_C`, properties } as never, {});
  const state = async (name: string, properties: object) => (await placed(name, properties)).state;
  const door = (value: string) => ({ mDoorConfiguration: { value: { value: `EDoorConfiguration::${value}` } } });
  expect(await state('Build_Wall_Door_8x4_01', {})).toBeUndefined();
  expect(await state('Build_Wall_Door_8x4_03_Steel', door('DC_Closed'))).toEqual([0, 1]);
  expect(await state('Build_Wall_Concrete_SDoor_8x4', door('DC_Open'))).toEqual([100, 0]);
  // Only a closed one stops the player.
  const solid = (value: string) => placed('Build_Wall_Door_8x4_01', door(value)).then((part) => part.solid);
  expect([await solid('DC_Auto'), await solid('DC_Closed'), await solid('DC_Open')]).toEqual([undefined, true, undefined]);
  for (const name of ['Door_8x4_01', 'Door_8x4_01_Steel', 'Door_8x4_03', 'Door_8x4_03_Steel', 'Concrete_CDoor_8x4', 'Concrete_SDoor_8x4'])
    expect((await placed(`Build_Wall_${name}`, door('DC_Closed'))).solid, name).toBe(true);
  expect(await state('Build_ConveyorAttachmentMergerPriority', { mInputPriorities: { values: [0, 0, 0] } })).toBeUndefined();
  expect(await state('Build_ConveyorAttachmentMergerPriorityLift', { mInputPriorities: { values: [0, 2, 1] } })).toEqual([0, 2, 1]);
  expect(await state('Build_Valve', { mUserFlowLimit: { value: -1 } })).toBeUndefined();
  expect(await state('Build_Valve', { mUserFlowLimit: { value: 2.5 } })).toEqual([0.75]);
  expect(await state('Build_Wall_8x4_01', {})).toBeUndefined();
});

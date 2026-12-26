import { describe, expect, it } from 'vitest';
import type { SaveComponent, SaveEntity } from '../blueprint/types';
import { rotate } from './math';
import { arrangePart, indicatorPlaces, type Find, type PartModels } from './pieces';

const part = (properties: object, typePath = 'part') =>
  ({
    typePath,
    transform: { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } },
    properties,
    components: [{ pathName: 'lift.ConveyorAny0' }, { pathName: 'lift.ConveyorAny1' }],
  }) as unknown as SaveEntity;
const arrange = (one: SaveEntity, pieces: PartModels<string>['pieces'], find?: Find) =>
  arrangePart(one, { sizes: [], pieces, numbers: {} }, () => 100, find)!.pieces().map((piece) => {
    if (!('at' in piece)) throw new Error('bent');
    return [piece.model, Math.round(piece.at.translation.z)] as const;
  });

it('draws a left-hand signal with its own model, or else as the mirror image', () => {
  const signal = part({ mIsLeftHanded: { value: true } });
  const drawn = (one: SaveEntity, pieces: PartModels<string>['pieces']) =>
    arrangePart(one, { model: 'right', sizes: [], pieces, numbers: {} }, () => 100)!.pieces().map((piece) => [piece.model, 'at' in piece && piece.at.scale3d.y]);
  expect(drawn(signal, { mLeftHandedMesh: 'left' })).toEqual([['left', 1]]);
  expect(drawn(signal, {})).toEqual([['right', -1]]);
  expect(drawn(part({}), { mLeftHandedMesh: 'left' })).toEqual([['right', 1]]);
});

describe('lifts', () => {
  const pieces = { mBottomMesh: 'bottom', mTopMesh: 'top', mMidMesh: 'mid', mHalfMidMesh: 'half', mBellowMesh: 'bellow' };
  const lift = (z: number, holes = ['', ''], type = 'Build_ConveyorLiftMk1') =>
    part({
      mTopTransform: { value: { properties: { Translation: { value: { x: 0, y: 0, z } } } } },
      mSnappedPassthroughs: { values: holes.map((pathName) => ({ pathName })) },
    }, type);
  const floor: Find = (name) => (name === 'hole' ? part({ mSnappedBuildingThickness: { value: 400 } }) : undefined);
  const middles = (one: SaveEntity) => arrange(one, pieces, floor).filter(([model]) => model === 'mid' || model === 'half');
  const mid = (...at: number[]) => at.map((z) => ['mid', z]);

  // What the game's own BuildStaticMeshes gives.
  it.each([
    ['up 2 m', lift(200), []],
    ['up 4 m', lift(400), mid(150)],
    ['up 7 m', lift(700), mid(150, 350, 550)],
    ['down 7 m', lift(-700), mid(-250, -450, -650)],
    ['down 7 m as a Mk.6', lift(-700, ['', ''], 'Build_ConveyorLiftMk6'), mid(-50, -250, -450)],
    ['up 7 m into a floor hole', lift(700, ['', 'hole']), [...mid(150, 350), ['half', 550]]],
    ['up 6 m out of a floor hole', lift(600, ['hole', '']), mid(200, 400)],
  ])('stacks the middles of a lift %s', (_, one, expected) => expect(middles(one)).toEqual(expected));

  it('puts the ends the right way round, each with a bellow', () => {
    const ends = (one: SaveEntity) => arrange(one, pieces, floor).filter(([model]) => model !== 'mid' && model !== 'half');
    expect(ends(lift(700))).toEqual([['bottom', 0], ['bellow', 0], ['top', 700], ['bellow', 700]]);
    expect(ends(lift(-700))).toEqual([['top', 0], ['bellow', 0], ['bottom', -700], ['bellow', -700]]);
    expect(ends(lift(700, ['hole', '']))).toEqual([['top', 700], ['bellow', 700]]);
  });

  it.each([['', 1], ['Level.Build_ConveyorBeltMk1_C_1.ConveyorAny1', 1], ['Level.Build_SmelterMk1_C_1.Output0', 2]])(
    'reaches out to %s with a bellow of %i m', (pathName, length) => {
      const find: Find = () => ({ properties: { mConnectedComponent: { value: { pathName } } } }) as unknown as SaveComponent;
      const bellow = arrangePart(lift(700), { sizes: [], pieces, numbers: {} }, () => 100, find)!.pieces()
        .find(({ model }) => model === 'bellow')!;
      expect('at' in bellow && [bellow.at.translation.x, bellow.at.scale3d.x]).toEqual([100, length]);
    },
  );
});

it('leaves out the shaft above the stops of an elevator', () => {
  const stop = (z: number) => ({ properties: { FloorStop: { value: { pathName: `${z}` } } } });
  const elevator = part({ mHeight: { value: 2000 }, mFloorStopInfos: { values: [stop(0), stop(1600)] } });
  const find: Find = (name) => ({ transform: { translation: { x: 0, y: 0, z: Number(name) } } }) as unknown as SaveEntity;
  const pieces = { mBottomMesh: 'bottom', mTopMesh: 'top', mHeightSegment4m: '4 m', mHeightSegment1m: '1 m' };
  const list = arrangePart(elevator, { sizes: [], pieces, numbers: {} }, () => 100, find)!.pieces()
    .map((piece) => [piece.model, 'at' in piece && piece.at.translation.z]);
  expect(list).toEqual([['bottom', 0], ['top', 2000], ['4 m', 400], ['4 m', 800], ...[1200, 1300, 1400, 1500].map((z) => ['1 m', z])]);
});

describe('flow indicators', () => {
  const point = (Location: object, way: object) =>
    ({ properties: { Location: { value: Location }, ArriveTangent: { value: way }, LeaveTangent: { value: way } } });
  const [origin, ahead] = [{ x: 0, y: 0, z: 0 }, { x: 600, y: 0, z: 0 }];
  const pipe = (...values: object[]) => part({ mSplineData: { values } });

  it('sits in the middle of a straight pipe, and turns with it', () => {
    const up = indicatorPlaces(pipe(point(origin, { x: 0, y: 300, z: 300 }), point({ x: 0, y: 600, z: 600 }, { x: 0, y: 300, z: 300 })))[0]!;
    expect(up.translation.y).toBeCloseTo(300);
    expect(up.translation.z).toBeCloseTo(300);
    const { x, y, z } = rotate(up.rotation, { x: 1, y: 0, z: 0 });
    expect([x, y, z].map((n) => Math.round(n * 100) / 100 + 0)).toEqual([0, 0.71, 0.71]);
  });
  it('is left out of a short pipe and a bent one', () => {
    expect(indicatorPlaces(pipe(point(origin, ahead), point({ x: 540, y: 0, z: 0 }, ahead)))).toEqual([]);
    expect(indicatorPlaces(pipe(point(origin, ahead), point({ x: 600, y: 600, z: 0 }, { x: 0, y: 600, z: 0 })))).toEqual([]);
  });
  it('lists the other places from the middle outwards', () => {
    const places = indicatorPlaces(pipe(point(origin, ahead), point({ x: 1000, y: 0, z: 0 }, ahead)));
    expect(places.map(({ translation }) => Math.abs(Math.round(translation.x) - 500))).toEqual([0, 100, 200]);
  });
  it('moves away from a bend in the middle', () => {
    const at = indicatorPlaces(pipe(point(origin, ahead), point({ x: 1000, y: 0, z: 0 }, ahead), point({ x: 1200, y: 200, z: 0 }, { x: 0, y: 300, z: 0 })))[0]!;
    expect(at.translation.x).toBeLessThan(700);
    expect(at.translation.x).toBeGreaterThan(200);
  });
});

it('tilts the holder of a pipe support about the pipe', () => {
  const sizes = [{ height: 175, model: 'low' }, { height: 275, model: 'high' }];
  const pieces = { mPole0: 'low pole', mPole1: 'high pole', mSupportMeshInstanceData: 'holder' };
  const support = (properties: object) => arrangePart(part(properties), { sizes, pieces, numbers: {} }, () => 0)!.pieces();
  const height = { mHeight: { value: 275 } };
  expect(support(height).map(({ model }) => model)).toEqual(['high']);
  const [pole, holder] = support({ ...height, mVerticalAngle: { value: 90 } });
  expect([pole!.model, holder!.model]).toEqual(['high pole', 'holder']);
  // Pitching up by a quarter turn moves what is below the pipe to where it runs to.
  const { x, z } = 'at' in holder! ? holder.at.translation : { x: 0, z: 0 };
  expect([Math.round(x), Math.round(z)]).toEqual([175, 275]);
});

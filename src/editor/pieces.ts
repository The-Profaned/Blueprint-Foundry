import * as THREE from 'three';
import type { SaveComponent, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { splinePosition } from '../rules/geometry';
import { GRID } from '../rules/limits';
import { add, distance, inverse, multiply, NO_ROTATION, rotate, subtract, toLocal, yaw, yawOf, ZERO } from './math';
import { allWirePoints } from './operations';
import { holeThickness, isLeftHanded, splinePoints, WIRE_DROP } from './shapes';

// Works out which of the game's models make up a part that varies in size, and where each goes, in
// the part's own space and the game's units (cm, Z up). It doesn't touch the models themselves, so
// that both the web editor and Unreal can draw from it. Piece names are the game's property names.

/** What parts.json lists for a part, with its models as files or already loaded. */
export interface PartModels<Model> {
  model?: Model | undefined;
  /** The whole part at each height it comes in. */
  sizes: readonly { height: number; model: Model }[];
  pieces: Partial<Record<string, Model>>;
  numbers: Partial<Record<string, number>>;
}

/** One stretch of a curve, given as Unreal's spline mesh takes it. `up` is never along the curve. */
export interface Bend {
  from: Vec3;
  leave: Vec3;
  to: Vec3;
  arrive: Vec3;
  up: Vec3;
}

/** A model in one place, or one whose length along X is laid along a bend. `places` are all where it can go, best first, when something may be in its way. */
export type Piece<Model> = { model: Model } & ({ at: Transform; places?: Transform[] } | { bend: Bend });

/** Finds a part or component of the same blueprint by its full name. */
export type Find = (name: string) => SaveEntity | SaveComponent | undefined;

export interface Arrangement<Model> {
  /** Parts with the same key look the same. Without one, the look is this part's alone. */
  key?: string;
  pieces(): Piece<Model>[];
}

const scale = (v: Vec3, by: number): Vec3 => ({ x: v.x * by, y: v.y * by, z: v.z * by });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (v: Vec3): Vec3 => scale(v, 1 / (Math.hypot(v.x, v.y, v.z) || 1));

const placed = (translation: Vec3, rotation = NO_ROTATION, scale3d = { x: 1, y: 1, z: 1 }): Transform => ({ translation, rotation, scale3d });
const raised = (z: number, rotation = NO_ROTATION): Transform => placed({ x: 0, y: 0, z }, rotation);

/** Unreal's pitch, in degrees: up from X. */
const pitched = (degrees: number) => {
  const half = THREE.MathUtils.degToRad(degrees) / 2;
  return { x: 0, y: -Math.sin(half), z: 0, w: Math.cos(half) };
};

// Along a curve --------------------------------------------------------------------------------

const UP: Vec3 = { x: 0, y: 0, z: 1 };

/**
 * Gives each stretch its up direction. That is the sky, as in the game, until the curve runs almost
 * straight up, where the sky says nothing. There each stretch goes on from the side of the last.
 */
function withUp(stretches: Omit<Bend, 'up'>[]): Bend[] {
  let side: Vec3 | undefined;
  return stretches.map((stretch) => {
    const [start, end] = [unit(stretch.leave), unit(stretch.arrive)];
    let up = UP;
    if (Math.max(Math.abs(start.z), Math.abs(end.z)) > 0.99) {
      const middle = unit(add(start, end));
      const level = Math.abs(middle.z) < 0.99 ? cross(UP, middle) : { x: 0, y: 1, z: 0 };
      const across = side ?? level;
      up = unit(cross(middle, subtract(across, scale(middle, dot(across, middle)))));
    }
    side = unit(cross(up, end));
    return { ...stretch, up };
  });
}

/** How finely a curve is measured, in steps for each pair of its points. */
const STEPS = 64;

/** A part's curve by distance along it. `way` is the direction it runs in there. */
function measure(part: SaveEntity): { total: number; at(along: number): { at: Vec3; way: Vec3 } } {
  const points = splinePoints(part);
  const marks: { at: Vec3; along: number }[] = [];
  for (let i = 1; i < points.length; i++)
    for (let step = i === 1 ? 0 : 1; step <= STEPS; step++) {
      const at = splinePosition(points[i - 1]!, points[i]!, step / STEPS);
      const last = marks.at(-1);
      marks.push({ at, along: last ? last.along + distance(last.at, at) : 0 });
    }
  return {
    total: marks.at(-1)?.along ?? 0,
    at(along) {
      const found = marks.findIndex((mark, i) => i > 0 && mark.along >= along);
      const mark = found < 0 ? marks.length - 1 : found;
      const [a, b] = [marks[mark - 1]!, marks[mark]!];
      const share = Math.min(1, (along - a.along) / (b.along - a.along || 1));
      const segment = Math.floor((mark - 1) / STEPS);
      return {
        at: add(a.at, scale(subtract(b.at, a.at), share)),
        way: directionAt(points[segment]!, points[segment + 1]!, (((mark - 1) % STEPS) + share) / STEPS),
      };
    },
  };
}

/** Cuts a part's curve into equal lengths, each as near to `length` as fits, as the game's BuildSplineMeshes does. */
export function bendsAlong(part: SaveEntity, length: number): Bend[] {
  const curve = measure(part);
  if (curve.total < 1) return [];
  const count = Math.max(1, Math.round(curve.total / length));
  const step = curve.total / count;
  const cuts = Array.from({ length: count + 1 }, (_, i) => curve.at(i * step));
  return withUp(cuts.slice(1).map((to, i) => {
    const from = cuts[i]!;
    return { from: from.at, leave: scale(from.way, step), to: to.at, arrive: scale(to.way, step) };
  }));
}

type CurvePoint = ReturnType<typeof splinePoints>[number];

function directionAt(a: CurvePoint, b: CurvePoint, t: number): Vec3 {
  const chord = subtract(b.location, a.location);
  const speed = add(
    scale(chord, 6 * t - 6 * t * t),
    add(scale(a.leaveTangent, 3 * t * t - 4 * t + 1), scale(b.arriveTangent, 3 * t * t - 2 * t)),
  );
  return unit(speed);
}

/** Half the length of a pipe's flow indicator, and how far from its middle the game looks for bends. */
const INDICATOR_REACH = 147.5;

/** Where a pipe can have its flow indicator: on straight stretches, those nearest to its middle first. The game takes the first with nothing in the way. */
export function indicatorPlaces(part: SaveEntity): Transform[] {
  const places: Transform[] = [];
  const curve = measure(part);
  const middle = curve.total / 2;
  const angle = (a: number, b: number) => THREE.MathUtils.radToDeg(Math.acos(Math.min(1, dot(curve.at(a).way, curve.at(b).way))));
  for (let off = 0; off <= middle - 275; off += 100) {
    const spots = [middle - off, middle + off].map((along) => {
      const [before, after] = [along - INDICATOR_REACH, along + INDICATOR_REACH];
      return { along, bend: angle(before, after), most: Math.max(angle(before, along), angle(along, after)) };
    });
    const spot = spots[0]!.bend <= spots[1]!.bend ? spots[0]! : spots[1]!;
    if (spot.bend >= 3 || spot.most >= 1.5) continue;
    const { at, way } = curve.at(spot.along);
    const level = Math.hypot(way.x, way.y);
    places.push(placed(at, multiply(yaw(THREE.MathUtils.radToDeg(Math.atan2(way.y, way.x))), pitched(THREE.MathUtils.radToDeg(Math.atan2(way.z, level))))));
  }
  return places;
}

/**
 * Every wire of a connection hangs equally deep in the world, however long it is. The game's shader
 * gives a slightly flatter curve than this parabola, by at most 1.5 cm.
 */
export function wireBends(part: SaveEntity): Bend[] {
  const down = rotate(inverse(part.transform.rotation), { x: 0, y: 0, z: -4 * WIRE_DROP });
  return allWirePoints(part).map((ends) => {
    const [from, to] = ends.map((end) => toLocal(part.transform, end)) as [Vec3, Vec3];
    const across = subtract(to, from);
    return withUp([{ from, leave: add(across, down), to, arrive: subtract(across, down) }])[0]!;
  });
}

const TRACK = '/Game/FactoryGame/Buildable/Factory/Train/Track/Build_RailroadTrack';

/** The part whose models a part has. The track inside a station looks like any other, and has no entry of its own. */
export const looksLike = (typePath: string): string =>
  typePath === `${TRACK}Integrated.Build_RailroadTrackIntegrated_C` ? `${TRACK}.Build_RailroadTrack_C` : typePath;

// Each kind of part ----------------------------------------------------------------------------

type Arrange = <Model>(part: SaveEntity, models: PartModels<Model>, lengthOf: (model: Model) => number, find?: Find) => Arrangement<Model> | undefined;

/** One end of a lift: in a floor hole through a floor this thick, or with a head and a bellow that reaches out this far. */
export type LiftEnd = { floor: number } | { bellow: number };

/** What the input and the output of a lift are joined to decides how they look. */
export function liftEnds(part: SaveEntity, find: Find = () => undefined): [LiftEnd, LiftEnd] {
  const end = (index: 0 | 1): LiftEnd => {
    const hole = part.properties.mSnappedPassthroughs?.values[index]?.pathName;
    const floor = hole && find(hole);
    if (floor) return { floor: holeThickness(floor as SaveEntity) };
    // Without a head, as into a splitter on the lift, the game counts one of its middle pieces as the floor.
    const mode: string = part.properties[index ? 'mOutputMeshDisplayMode' : 'mInputMeshDisplayMode']?.value?.value ?? '';
    if (mode.endsWith('MDM_Empty')) return { floor: LIFT_STEP };
    const connection = part.properties.mIsReversed?.value ? 1 - index : index;
    const own = part.components.find(({ pathName }) => pathName.endsWith(`ConveyorAny${connection}`));
    const other: string = (own && find(own.pathName))?.properties.mConnectedComponent?.value?.pathName ?? '';
    // The other's mConnectorClearance, which is 1 m for every machine, splitter and merger, and 2 m for lifts.
    const clearance = !other || other.includes('.Build_ConveyorBelt') ? 0 : other.includes('.Build_ConveyorLift') ? 200 : 100;
    return { bellow: 100 + clearance };
  };
  return [end(0), end(1)];
}

const LIFT_STEP = 200;
/** Half a turn about the side axis. */
const UPSIDE_DOWN = { x: 0, y: 1, z: 0, w: 0 };

/** As the game's BuildStaticMeshes: the pieces overlap on purpose. The input is always at the origin. */
const arrangeLift: Arrange = (part, { pieces }, _, find) => {
  const { mBottomMesh, mTopMesh, mMidMesh, mHalfMidMesh = mMidMesh, mBellowMesh } = pieces;
  if (!mBottomMesh || !mTopMesh || !mMidMesh || !mHalfMidMesh) return undefined;
  const saved = part.properties.mTopTransform.value.properties;
  const height: number = saved.Translation?.value.z ?? 0;
  const turned = saved.Rotation?.value ?? NO_ROTATION;
  const [input, output] = liftEnds(part, find);
  return {
    key: `${part.typePath}|${Math.round(height)}|${(Math.round(yawOf(turned)) + 360) % 360}|${JSON.stringify([input, output])}`,
    pieces() {
      const down = height < 0;
      const way = down ? -1 : 1;
      const [under, over] = [input, output].map((end) => ('floor' in end ? end.floor : undefined));
      const reach = Math.abs(height) - ((under ?? 0) + (over ?? 0)) / 2;
      const [fromFloor, toFloor] = [under !== undefined, over !== undefined];
      const count = Math.max(1, Math.round(reach / LIFT_STEP) + (fromFloor && toFloor ? 0 : 1));
      const endsInHalf = toFloor && Math.floor(reach) % LIFT_STEP !== 0 && (!fromFloor || down);
      const last = count - 1;
      // Only the Mk.6 has an arrow on its middle, which has to point the right way.
      const flips = down && part.typePath.includes('ConveyorLiftMk6');
      const middleTurn = toFloor && !fromFloor || part.properties.mIsBeltUsingInputRotation?.value ? NO_ROTATION : turned;

      const list: Piece<typeof mMidMesh>[] = [];
      for (let i = fromFloor ? 0 : 1; i < count; i++) {
        if (i === last && !toFloor) break;
        const isHalf = (i === last && endsInHalf) || (fromFloor && !toFloor && down && i === last - 1);
        let shift = 50;
        if (fromFloor) {
          shift = (-way * under!) / 2;
          if (down) shift += isHalf || flips ? LIFT_STEP / 2 : LIFT_STEP;
        }
        const z = way * LIFT_STEP * i - shift;
        list.push({
          model: isHalf && !(i === 0 && count > 1) ? mHalfMidMesh : mMidMesh,
          at: flips ? raised(z + LIFT_STEP, multiply(middleTurn, UPSIDE_DOWN)) : raised(z, middleTurn),
        });
      }
      const finish = (end: LiftEnd, model: typeof mMidMesh, z: number, rotation: typeof turned) => {
        if (!('bellow' in end)) return;
        list.push({ model, at: raised(z, rotation) });
        if (!mBellowMesh) return;
        const start = rotate(rotation, { x: 100, y: 0, z: 0 });
        list.push({ model: mBellowMesh, at: placed({ ...start, z }, rotation, { x: end.bellow / 100, y: 1, z: 1 }) });
      };
      // With the input in a hole and no room for a middle, the output's end is all there is.
      finish(input, down ? mTopMesh : mBottomMesh, 0, NO_ROTATION);
      if (count > 1 || fromFloor) finish(output, down ? mBottomMesh : mTopMesh, height, turned);
      return list;
    },
  };
};

/** A beam's model is one stretch of it, starting at the origin and running along X. Only shelves repeat it. */
const arrangeBeam: Arrange = (part, { model }, lengthOf) => {
  if (!model) return undefined;
  const length: number = part.properties.mLength.value;
  return {
    ...(length % GRID === 0 && { key: `${part.typePath}|${length}` }),
    pieces() {
      const own = Math.max(GRID, Math.round(lengthOf(model) / GRID) * GRID);
      const count = part.typePath.includes('Beam_Shelf') ? Math.max(1, Math.ceil(length / own)) : 1;
      const step = length / count;
      return Array.from({ length: count }, (_, i) => ({
        model,
        at: placed({ x: i * step, y: 0, z: 0 }, NO_ROTATION, { x: step / own, y: 1, z: 1 }),
      }));
    },
  };
};

const LADDER_SEGMENT = 200;
const LADDER_MOST = 10;

const arrangeLadder: Arrange = (part, { pieces }) => {
  const segment = pieces.mLadderSegmentMesh!;
  const count: number = Math.min(LADDER_MOST, Math.max(1, part.properties.mNumSegments?.value ?? 1));
  return {
    key: `${part.typePath}|${count}`,
    pieces: () => Array.from({ length: count }, (_, i) => ({ model: segment, at: raised(i * LADDER_SEGMENT, yaw(90)) })),
  };
};

/** The shaft leaves out the 4 m above each floor stop, because the stops bring their own. */
const arrangeElevator: Arrange = (part, { pieces }, _, find) => {
  const { mBottomMesh, mTopMesh, mHeightSegment4m, mHeightSegment1m, mElevatorCabinClass } = pieces;
  if (!mBottomMesh || !mTopMesh || !mHeightSegment4m || !mHeightSegment1m) return undefined;
  const height: number = part.properties.mHeight?.value ?? 0;
  const cabin: number = part.properties.mHeightOfCabin?.value ?? 0;
  // The game saves which stops there are, not how high. Without `find` the shaft runs on through them.
  const stops: number[] = (part.properties.mFloorStopInfos?.values ?? []).flatMap(({ properties }: any) => {
    const stop = find?.(properties.FloorStop?.value.pathName);
    return stop && 'transform' in stop ? [toLocal(part.transform, stop.transform.translation).z] : [];
  });
  return {
    key: `${part.typePath}|${Math.round(height)}|${Math.round(cabin)}|${stops.map(Math.round)}`,
    pieces() {
      const list = [{ model: mBottomMesh, at: raised(0) }, { model: mTopMesh, at: raised(height) }];
      if (mElevatorCabinClass) list.push({ model: mElevatorCabinClass, at: raised(cabin) });
      // The game keeps the long pieces 1 m clear of a stop above them.
      const isFree = (from: number, to: number) => stops.every((stop) => to <= stop || from >= stop + 400);
      for (let at = 0; at < height; ) {
        if (at + 400 <= height && isFree(at, at + 500)) {
          list.push({ model: mHeightSegment4m, at: raised(at) });
          at += 400;
        } else {
          if (isFree(at, at + 100)) list.push({ model: mHeightSegment1m, at: raised(at) });
          at += 100;
        }
      }
      return list;
    },
  };
};

/** How far a floor hole's caps sit inside the floor's faces. */
const CAP_INSET = 3;

/** Unreal's rotation: pitch 90 turns +X up and +Z backwards. */
function rotator(numbers: PartModels<unknown>['numbers'], name: string, moreRoll = 0) {
  const [pitch, yaw, roll] = ['Pitch', 'Yaw', 'Roll'].map((axis) => THREE.MathUtils.degToRad(numbers[`${name}.${axis}`] ?? 0));
  const [sp, cp, sy, cy, sr, cr] = [pitch!, yaw!, roll! + THREE.MathUtils.degToRad(moreRoll)].flatMap((angle) => [Math.sin(angle), Math.cos(angle)]) as [
    number, number, number, number, number, number,
  ];
  const matrix = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(cp * cy, cp * sy, sp),
    new THREE.Vector3(sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp),
    new THREE.Vector3(-(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp),
  );
  const { x, y, z, w } = new THREE.Quaternion().setFromRotationMatrix(matrix);
  return { x, y, z, w };
}

/** Built outwards from the middle of the floor, as the game's own header does it. */
const arrangeFloorHole: Arrange = (part, { pieces, numbers }) => {
  const { mCapMesh, mMidMesh } = pieces;
  const step = numbers.mMidMeshLength;
  if (!mCapMesh || !mMidMesh || !step) return undefined;
  const thickness = holeThickness(part);
  return {
    key: `${part.typePath}|${Math.round(thickness)}`,
    pieces() {
      const [x, y, z] = ['X', 'Y', 'Z'].map((axis) => numbers[`mEndCapTranslation.${axis}`] ?? 0);
      const cap = (side: 1 | -1) => ({
        model: mCapMesh,
        at: placed(
          { x: side * x!, y: side * y!, z: side * (z! + thickness / 2 - CAP_INSET) },
          rotator(numbers, 'mEndCapRotation', side < 0 ? 180 : 0),
        ),
      });
      const middle = rotator(numbers, 'mMidMeshRotation');
      return [
        cap(1),
        cap(-1),
        ...Array.from({ length: Math.round(thickness / step) }, (_, i) => ({ model: mMidMesh, at: raised(i * step - thickness / 2, middle) })),
      ];
    },
  };
};

/** The part at its real size, or undefined if the list has nothing that fits it. `lengthOf` is how far a model reaches along X, in cm. */
export const arrangePart: Arrange = (part, models, lengthOf, find) => {
  const { model, sizes, pieces } = models;
  if (part.properties.mTopTransform) return arrangeLift(part, models, lengthOf, find);
  if (part.properties.mSplineData) {
    // The game stretches the pipe's 1 m model over 2 m.
    const stretch = /Build_Pipeline/.test(part.typePath) ? 2 : 1;
    if (!model) return undefined;
    return {
      pieces() {
        const list: Piece<typeof model>[] = bendsAlong(part, stretch * lengthOf(model)).map((bend) => ({ model, bend }));
        const places = pieces.mFlowIndicatorClass ? indicatorPlaces(part) : [];
        return places[0] ? [...list, { model: pieces.mFlowIndicatorClass!, at: places[0], places }] : list;
      },
    };
  }
  if (part.properties.mLength) return arrangeBeam(part, models, lengthOf);
  if (pieces.mWireMesh) {
    const bends = wireBends(part);
    return bends.length ? { pieces: () => bends.map((bend) => ({ model: pieces.mWireMesh!, bend })) } : undefined;
  }
  if (pieces.mCapMesh) return arrangeFloorHole(part, models, lengthOf);
  if (pieces.mLadderSegmentMesh) return arrangeLadder(part, models, lengthOf);
  if (pieces.mHeightSegment4m) return arrangeElevator(part, models, lengthOf, find);
  if (sizes.length > 0) {
    // The game leaves out the height when it is the usual, shortest one.
    const height: number = part.properties.mHeight?.value ?? 0;
    const off = (size: { height: number }) => Math.abs(size.height - height);
    const best = sizes.reduce((a, b) => (off(b) < off(a) ? b : a));
    const angle: number = part.properties.mVerticalAngle?.value ?? 0;
    const [pole, holder] = [pieces[`mPole${sizes.indexOf(best)}`], pieces.mSupportMeshInstanceData];
    if (angle && pole && holder) {
      // The holder's model is where it goes on the shortest pole, and it tilts about the middle of the pipe.
      const at = placed(add({ x: 0, y: 0, z: best.height }, rotate(pitched(angle), { x: 0, y: 0, z: -sizes[0]!.height })), pitched(angle));
      return { key: `${part.typePath}|${best.height}|${angle}`, pieces: () => [{ model: pole, at: placed(ZERO) }, { model: holder, at }] };
    }
    // Zero is the game's own default, for as it is.
    const thick: number = part.properties.mPoleScale?.value.x || 1;
    return { key: `${part.typePath}|${best.height}|${thick}`, pieces: () => [{ model: best.model, at: placed(ZERO, NO_ROTATION, { x: thick, y: thick, z: 1 }) }] };
  }
  // The game has a model of its own for these. An export from before that was known only has the other side's.
  if (isLeftHanded(part) && pieces.mLeftHandedMesh) return { key: `${part.typePath}|left`, pieces: () => [{ model: pieces.mLeftHandedMesh!, at: placed(ZERO) }] };
  if (model && isLeftHanded(part)) return { key: `${part.typePath}|left`, pieces: () => [{ model, at: placed(ZERO, NO_ROTATION, { x: 1, y: -1, z: 1 }) }] };
  return model && { key: part.typePath, pieces: () => [{ model, at: placed(ZERO) }] };
};

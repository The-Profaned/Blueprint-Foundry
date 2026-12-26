import type { Transform, Vec3 } from '../blueprint/types';
import { Curve } from './curve';
import { isBelt, isLift, isPipe } from './families';
import { dot, multiply, rotate, vec, add, distance } from './geometry';
import { headLiftFrom, headLiftOf, liftEndsAround, type HeadLift } from './headLift';
import { lineSpot } from './onLine';
import { nearby } from './outlines';
import { placementOf } from './placement';
import type { PlacedPart, RulesContext } from './types';

// What the game shows at the connections of a hologram, and of the buildings near it: plates and arrows for belts and
// pipes, and a bolt for power. The meshes are its own, so they are only named here.

export interface Mark {
  mesh: 'Arrows' | 'Frame' | 'PipeFrame' | 'Power' | 'Lift';
  color: 'input' | 'output' | 'neutral' | 'power' | 'lift';
  at: Transform;
}

/**
 * How far the meshes stand off the connection, and how much higher the arrows are than a belt.
 * Measured in public pictures of a storage container and a splitter being placed, to within about 10 cm.
 */
const FRAME_AWAY = 50;
const ARROW_AWAY = 150;
/** Behind a plate. */
const ARROW_BEHIND = 200;
const ARROW_UP = 70;
/** mProducerArrowRelativeLocation: pumps and valves only have an arrow over their output. */
const PUMP_ARROW_UP = 200;

const ONE = vec(1, 1, 1);
const HALF_TURN = { x: 0, y: 0, z: 1, w: 0 };

function connectionMarks({ typePath, transform, links }: PlacedPart, isHeld: boolean): Mark[] {
  // shortcut: the game gives a line one arrow of its own while it is drawn, but no picture shows where.
  if (isBelt(typePath) || isLift(typePath) || isPipe(typePath)) return [];
  const { native, hologram = '', connections = [] } = placementOf(typePath) ?? {};
  const place = (at: Transform, forward: number, up: number, isTurned = false): Transform => ({
    translation: add(at.translation, add(rotate(at.rotation, vec(forward, 0, 0)), rotate(transform.rotation, vec(0, 0, up)))),
    rotation: isTurned ? multiply(at.rotation, HALF_TURN) : at.rotation,
    scale3d: ONE,
  });
  // The game's own files place this one.
  if (native === 'FGPipeHyperStart' && isHeld) {
    const at = { ...transform, translation: add(transform.translation, rotate(transform.rotation, vec(-350, 0, 100))), scale3d: ONE };
    const power = connections.filter(({ kind }) => kind === 'power').map((point) => powerMark(transform, point));
    return [{ mesh: 'Arrows', color: 'output', at }, ...power];
  }
  // Its hologram has one mesh, also with an outlet on both sides of the wall.
  const powers = connections.filter(({ kind, hidden }) => isHeld && kind === 'power' && !hidden).slice(0, /PowerPole/.test(hologram) ? 1 : undefined);
  const isAttachment = /^FG(ConveyorAttachment|Pipeline(Pump|Junction))Hologram$/.test(hologram) || native === 'FGBuildablePipelinePump';
  const lines = connections.flatMap(({ name, kind, direction, position, rotation, snapOnly, moving }): Mark[] => {
    if (!(kind === 'belt' || kind === 'pipe') || snapOnly || moving || links?.some(({ own }) => own === name)) return [];
    const at = { translation: add(transform.translation, rotate(transform.rotation, position)), rotation: multiply(transform.rotation, rotation), scale3d: ONE };
    const color = direction === 'any' ? 'neutral' : direction;
    if (kind === 'pipe' && isAttachment) return direction === 'output' ? [{ mesh: 'Arrows', color, at: place(at, 0, PUMP_ARROW_UP) }] : [];
    const hasFrame = isHeld && !isAttachment;
    // shortcut: no picture shows a pipe's plate, so it stands as far out as a belt's.
    const frame: Mark[] = hasFrame ? [{ mesh: kind === 'belt' ? 'Frame' : 'PipeFrame', color, at: place(at, FRAME_AWAY, 0) }] : [];
    if (direction === 'any') return frame;
    const arrows = place(at, hasFrame ? ARROW_BEHIND : ARROW_AWAY, kind === 'belt' ? ARROW_UP : 0, direction === 'input');
    return [...frame, { mesh: 'Arrows', color, at: arrows }];
  });
  return [...lines, ...powers.map((point) => powerMark(transform, point))];
}

const powerMark = ({ translation, rotation }: Transform, point: { position: Vec3; rotation: Transform['rotation'] }): Mark => ({
  mesh: 'Power',
  color: 'power',
  at: { translation: add(translation, rotate(rotation, point.position)), rotation: multiply(rotation, point.rotation), scale3d: ONE },
});

/** Where the lift of a pump that is held on a pipe ends. */
function liftOf(pump: PlacedPart, parts: readonly PlacedPart[]): { own: HeadLift | undefined; others: Transform[] } | undefined {
  if (!headLiftOf(pump.typePath)) return undefined;
  const spot = lineSpot(pump, parts);
  if (spot?.kind !== 'on' && spot?.kind !== 'end') return undefined;
  const { line } = spot;
  const curve = Curve.of(line);
  const way = spot.kind === 'end' ? (spot.end ? -1 : 1)
    : dot(rotate(pump.transform.rotation, vec(1, 0, 0)), curve.direction(curve.at(spot.offset))) < 0 ? -1 : 1;
  const isBehind = spot.kind === 'end' && placementOf(pump.typePath)!.connections.find(({ name }) => name === spot.connection)!.direction === 'input';
  const offset = spot.kind === 'on' ? spot.offset : spot.end ? curve.length : 0;
  return {
    own: isBehind ? undefined : headLiftFrom(pump, { pipe: line, offset, way }, parts),
    others: liftEndsAround(line, parts).map(({ at }) => at).filter(({ translation }) => distance(translation, pump.transform.translation) > 1),
  };
}

export interface Marks {
  marks: Mark[];
  /** Where a small ring runs from a pump to the ends of its lift. */
  paths: HeadLift['paths'];
}

/** What to show with these holograms. */
export function marksFor(placing: readonly PlacedPart[], context: RulesContext): Marks {
  const lifts = placing.flatMap((part) => liftOf(part, context.parts) ?? []);
  // As big as in the wiki's film of it, next to the small ring.
  const ring = (at: Transform): Mark => ({ mesh: 'Lift', color: 'lift', at: { ...at, scale3d: vec(2, 1.1, 1.1) } });
  return {
    marks: [
      ...placing.flatMap((part) => connectionMarks(part, true)),
      ...nearby(placing, context).flatMap((part) => connectionMarks(part, false)),
      ...lifts.flatMap(({ own, others }) => [...(own?.ends.map(({ at }) => at) ?? []), ...others]).map(ring),
    ],
    paths: lifts.flatMap(({ own }) => own?.paths ?? []),
  };
}

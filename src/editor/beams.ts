import type { Blueprint, Quat, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { isOccupied, addPart, type PartTemplate } from './operations';
import type { DrawAim, Drawer, Preview } from './drawing';
import type { Ray } from '../feel';
import { rules, type RulesContext } from '../rules';
import { BEAM_MAX_LENGTH, GRID } from '../rules/limits';
import { add, distance, multiply, rotate, subtract, yaw } from './math';

/** How long a beam looks before its first click, in cm. */
const FIRST_LENGTH = 400;
/** In the samples, beams are rolled in steps of 15 degrees. */
const ROLL_STEP = 15;
/** Two beams whose ends pass this close to the pointer look the same, such as one going up and one going away. In cm. */
const SAME_WAY = 25;
const MODES = ['Default', 'Diagonal', 'Freeform'];

const X: Vec3 = { x: 1, y: 0, z: 0 };
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const scale = (v: Vec3, by: number): Vec3 => ({ x: v.x * by, y: v.y * by, z: v.z * by });
const unit = (v: Vec3): Vec3 => scale(v, 1 / Math.hypot(v.x, v.y, v.z));

/** Every way along the axes, and every way halfway between two or three of them. */
const DIAGONAL: Vec3[] = [-1, 0, 1]
  .flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => ({ x, y, z }))))
  .filter(({ x, y, z }) => x || y || z)
  .map(unit);
const STRAIGHT = DIAGONAL.filter(({ x, y, z }) => Math.abs(x) + Math.abs(y) + Math.abs(z) === 1);

/** The shortest turn from one direction to another. */
function turnBetween(from: Vec3, to: Vec3): Quat {
  const w = 1 + dot(from, to);
  if (w < 1e-9) {
    // Right round, over any axis square to it.
    const side = unit(Math.abs(from.z) < 0.9 ? { x: -from.y, y: from.x, z: 0 } : { x: 0, y: -from.z, z: from.y });
    return { ...side, w: 0 };
  }
  const q = {
    x: from.y * to.z - from.z * to.y,
    y: from.z * to.x - from.x * to.z,
    z: from.x * to.y - from.y * to.x,
    w,
  };
  const size = Math.hypot(q.x, q.y, q.z, q.w);
  return { x: q.x / size, y: q.y / size, z: q.z / size, w: q.w / size };
}

/** Points a beam from its start's rotation along a direction. It stays level sideways unless it is upright or goes straight on. */
function pointed(start: Quat, direction: Vec3): Quat {
  const own = rotate(start, X);
  if (Math.abs(direction.z) > 0.9999 || dot(own, direction) > 0.9999) return multiply(turnBetween(own, direction), start);
  const pitch = Math.asin(direction.z) / 2;
  const heading = yaw((Math.atan2(direction.y, direction.x) * 180) / Math.PI);
  return multiply(heading, { x: 0, y: -Math.sin(pitch), z: 0, w: Math.cos(pitch) });
}

const wholeLength = (length: number) => Math.min(BEAM_MAX_LENGTH, Math.max(GRID, Math.round(length / GRID) * GRID));

/** The point of a line through `from` that passes closest to the ray, as a distance along the line. */
function alongLine(from: Vec3, direction: Vec3, ray: Ray): number {
  const apart = subtract(ray.origin, from);
  const across = dot(direction, ray.direction);
  const slant = 1 - across * across;
  if (slant < 1e-6) return 0;
  return (dot(apart, direction) - across * dot(apart, ray.direction)) / slant;
}

/** Builds a beam as the game does: the first click sets where it starts, the second its direction and length. */
export class BeamDrawer implements Drawer {
  readonly modes = MODES;
  private start: Transform | undefined;
  private turns = 0;
  private modeIndex = 0;
  private shown: { key: string; blueprint: Blueprint; preview: Preview } | undefined;

  constructor(readonly template: PartTemplate) {}

  get isStarted(): boolean {
    return this.start !== undefined;
  }

  get hint(): string {
    return this.start ? 'Click where the beam should end.' : 'Click where the beam should start.';
  }

  get mode(): string {
    return MODES[this.modeIndex]!;
  }

  nextMode(): void {
    this.modeIndex = (this.modeIndex + 1) % MODES.length;
  }

  rotate(steps: number): void {
    this.turns += steps;
  }

  back(): boolean {
    const had = this.isStarted;
    this.start = undefined;
    this.turns = 0;
    return had;
  }

  /** Beams have no connectors. */
  targets(): [] {
    return [];
  }

  preview(blueprint: Blueprint, aim: DrawAim, context: RulesContext): Preview {
    const beam = this.beamAt(aim, context);
    if (!beam) return { issues: [] };
    const key = JSON.stringify(beam);
    if (this.shown?.key !== key || this.shown.blueprint !== blueprint)
      this.shown = { key, blueprint, preview: { part: this.partOf(beam), issues: this.check(beam, context), turns: 'the beam' } };
    return this.shown.preview;
  }

  click(blueprint: Blueprint, aim: DrawAim, context: RulesContext): { blueprint?: Blueprint; message?: string } {
    const beam = this.beamAt(aim, context);
    if (!beam) return { message: this.hint };
    if (!this.start) {
      this.start = beam.transform;
      this.turns = 0;
      return {};
    }
    const refused = this.check(beam, context).find(({ severity }) => severity === 'error');
    if (refused) return { message: refused.message };
    if (isOccupied(blueprint, this.template.typePath, beam.transform)) return { message: 'There is already one in that spot.' };
    const template = { ...this.template, part: this.partOf(beam) };
    this.back();
    return { blueprint: addPart(blueprint, template, beam.transform).blueprint };
  }

  private beamAt(aim: DrawAim, context: RulesContext): { transform: Transform; length: number } | undefined {
    if (this.start) return this.stretch(this.start, aim, context);
    const transform = this.snapped(aim, context, this.turns * rules.rotationStep(this.template.typePath));
    return transform && { transform, length: FIRST_LENGTH };
  }

  /** Where a new beam would start if this were the first click. */
  private snapped({ point, partId, fine = false }: DrawAim, context: RulesContext, turn = 0): Transform | undefined {
    if (!point) return undefined;
    const wanted = { translation: point, rotation: yaw(turn), scale3d: { x: 1, y: 1, z: 1 } };
    const hit = { point, ...(partId && { partId }) };
    return rules.snap(
      { id: '', typePath: this.template.typePath, transform: wanted, length: FIRST_LENGTH },
      { ...context, hit, fine },
    );
  }

  private stretch(start: Transform, aim: DrawAim, context: RulesContext): { transform: Transform; length: number } {
    const from = start.translation;
    const { direction, length } =
      this.mode === 'Freeform' ? this.freely(from, aim, context) : this.along(start, aim, context, this.mode === 'Default' ? STRAIGHT : DIAGONAL);
    const half = (this.turns * ROLL_STEP * Math.PI) / 360;
    const roll = { x: Math.sin(half), y: 0, z: 0, w: Math.cos(half) };
    return { transform: { ...start, rotation: multiply(pointed(start.rotation, direction), roll) }, length };
  }

  /**
   * The allowed direction and whole length whose end is seen closest to the pointer. Of those that look the
   * same from here, the one that ends nearest to what is pointed at in the designer, or else the shortest.
   */
  private along(start: Transform, { ray, point }: DrawAim, { designerSize }: RulesContext, directions: Vec3[]): { direction: Vec3; length: number } {
    const isInside = point && Math.abs(point.x) <= designerSize.x / 2 && Math.abs(point.y) <= designerSize.y / 2;
    const own = { direction: rotate(start.rotation, X), length: GRID };
    const apart = subtract(start.translation, ray.origin);
    const passes = add(ray.origin, scale(ray.direction, dot(apart, ray.direction)));
    // While still looking at the start, no direction has been chosen yet.
    if (distance(passes, start.translation) < GRID / 2) return own;
    // Level ones first, then those that go up, so that they win when several look the same.
    const world = directions
      .map((own) => rotate(start.rotation, own))
      .sort((a, b) => Math.abs(a.z) - Math.abs(b.z) || b.z - a.z);
    const ways = world
      // Seen end on, a beam of any length looks the same.
      .filter((direction) => Math.abs(dot(direction, ray.direction)) <= 0.98)
      .map((direction) => {
        const reach = Math.min(BEAM_MAX_LENGTH, Math.max(GRID, alongLine(start.translation, direction, ray)));
        const end = add(start.translation, scale(direction, reach));
        const seen = subtract(end, ray.origin);
        const off = Math.acos(Math.min(1, dot(unit(seen), ray.direction)));
        const miss = off * Math.hypot(seen.x, seen.y, seen.z);
        return { direction, length: wholeLength(reach), off, miss, far: isInside ? distance(end, point) : reach };
      });
    if (ways.length === 0) return own;
    const closest = ways.reduce((best, way) => (way.off < best.off - 1e-6 ? way : best));
    const alike = [closest, ...ways.filter(({ miss }) => miss <= closest.miss + SAME_WAY)];
    return alike.reduce((best, way) => (way.far < best.far - 1e-3 ? way : best));
  }

  /** Straight to what is pointed at, or into the air as far away as the start is. */
  private freely(from: Vec3, aim: DrawAim, context: RulesContext): { direction: Vec3; length: number } {
    const target = this.snapped(aim, context)?.translation;
    const { origin, direction: look } = aim.ray;
    const to = target ?? add(origin, scale(look, distance(origin, from)));
    const reach = distance(from, to);
    if (reach < 1) return { direction: scale(look, -1), length: GRID };
    const direction = unit(subtract(to, from));
    return { direction, length: target ? Math.min(BEAM_MAX_LENGTH, reach) : wholeLength(reach) };
  }

  private partOf({ transform, length }: { transform: Transform; length: number }): SaveEntity {
    const part = structuredClone(this.template.part);
    part.transform = transform;
    part.properties.mLength.value = length;
    return part;
  }

  private check({ transform, length }: { transform: Transform; length: number }, context: RulesContext) {
    return rules.check([{ id: '', typePath: this.template.typePath, transform, length }], context);
  }
}

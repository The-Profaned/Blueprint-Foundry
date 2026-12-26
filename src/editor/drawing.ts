import type { Blueprint, Quat, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import type { Ray } from '../feel';
import { catalog } from '../catalog';
import { guideEnd, placementOf, rules, toPlacedParts, type Guide, type PlacementIssue, type RulesContext } from '../rules';
import { addLift, addSpline, addWire, endOf, withoutHead, type Joins, type LineResult } from './connect';
import { awayFrom, branchConnectors, canJoin, freeConnectors, railways, type Connector, type LineKind } from './connectors';
import { endsInHoles, holeConnectors, joinOf, tieToHole } from './holes';
import { add, distance, inverse, multiply, rotate, subtract, yaw, yawOf } from './math';
import { addPart, nameSource, setWires, type PartTemplate } from './operations';
import { BELT_BEND_RADIUS, HYPERTUBE_BEND_RADIUS, LIFT_LOWEST_SEEN, PIPE_BEND_RADIUS } from '../rules/limits';
import {
  backwards, route2D, routeBelt, routeCurve, routeHorizontalToVertical, routeNoodle, routePipe, routeRail, routeStraight,
  squareHeading, turnedRound, type End, type RoutePoint,
} from './routes';
import { endOn, faceLine, findStand, raised, supportPart, type Facing, type Stand } from './supports';
import { towerWires } from './towers';
import { addSwitchControl, canCutTwice, cutTrackAt, endNow, middleOf, sortBranches } from './tracks';
import { hasMarks, upgradeLine } from './upgradeLine';

export type DrawKind = LineKind | 'lift';

const BENDS = { belt: 'belt', pipe: 'pipe', hyper: 'hypertube', rail: 'track', power: 'power line', lift: 'lift' } satisfies Record<DrawKind, string>;
const TOO_NEAR = 'Move away from the start.';
const CUT_TOO_SHORT = 'The two ends are too close together on this track. The piece between them would be shorter than 12 m.';

/** What a template draws, or undefined if it is placed as a whole. */
export function drawKind({ part, components }: PartTemplate): DrawKind | undefined {
  if (part.properties.mTopTransform) return 'lift';
  if (part.properties.mWireInstances) return 'power';
  if (!part.properties.mSplineData) return undefined;
  const has = (name: string) => components.some(({ instanceName }) => instanceName.includes(`.${name}`));
  if (has('ConveyorAny')) return 'belt';
  if (has('PipelineConnection')) return 'pipe';
  if (has('PipeHyperConnection')) return 'hyper';
  return has('TrackConnection') ? 'rail' : undefined;
}

/** Where the pointer is while drawing. */
export interface DrawAim {
  /** The connector under the pointer. */
  connector?: Connector | undefined;
  /** The surface under the pointer. */
  point?: Vec3 | undefined;
  /** The part that surface belongs to. */
  partId?: string | undefined;
  /** The way that surface faces, where it is known. */
  normal?: Vec3 | undefined;
  /** True while Ctrl is held. */
  fine?: boolean;
  /** How far a loose end that is locked was moved by the arrow keys, with its new pole. */
  nudge?: Vec3 | undefined;
  /** Where the pointer looks along. */
  ray: Ray;
  /** How high up the vertical line through a point the pointer is. */
  heightOver(column: Vec3): number;
}

export interface Preview {
  /** The part as it would be saved. Missing when it can't be drawn like this. */
  part?: SaveEntity;
  /** The supports that are put up along with it. */
  also?: SaveEntity[];
  /** The placed line that it is built over. */
  replaces?: string | undefined;
  /** What a loose end lines up with while Ctrl is held. */
  guides?: Guide[] | undefined;
  /** What the wheel turns here, if anything. An end on a connector faces the way that one does. */
  turns?: 'the end' | 'the new pole' | 'the beam' | undefined;
  issues: PlacementIssue[];
  /** Why there is no part. */
  message?: string;
}

/** Builds a part with two clicks, one for each end. */
export interface Drawer {
  readonly isStarted: boolean;
  /** The next click sets the height of a new pole. */
  readonly isRaising?: boolean;
  /** What the next click does. */
  readonly hint: string;
  /** The names of the build modes, empty when there is only one. */
  readonly modes: string[];
  readonly mode: string | undefined;
  nextMode(): void;
  rotate(steps: number): void;
  /** Forgets the start. Returns false if there was nothing to forget. */
  back(): boolean;
  /** The connectors that make sense to click next. */
  targets(blueprint: Blueprint): Connector[];
  preview(blueprint: Blueprint, aim: DrawAim, context: RulesContext): Preview;
  /** Returns the changed blueprint once the second end is set. */
  click(blueprint: Blueprint, aim: DrawAim, context: RulesContext): { blueprint?: Blueprint; message?: string };
}

/** How far a loose end without a support sits above the surface it was clicked on, in cm. */
const CLEARANCE: Record<DrawKind, number> = { belt: 100, lift: 100, pipe: 175, hyper: 175, rail: 0, power: 0 };
const TURN_STEP: Record<DrawKind, number> = { belt: 45, pipe: 45, hyper: 45, rail: 15, lift: 90, power: 0 };
/** The game's build modes, by its own names and in its order. */
const MODES: Partial<Record<DrawKind, string[]>> = {
  belt: ['Default', 'Straight', 'Curve'],
  pipe: ['Auto', 'Auto 2D', 'Noodle', 'Horizontal to Vertical', 'Curve', 'Straight'],
  hyper: ['Auto', 'Auto 2D', 'Noodle', 'Horizontal to Vertical', 'Curve'],
  lift: ['Default', 'Reversed'],
};
/** How much of a belt or pipe shows before its first end is set, in cm. Half of it is inside a splitter. That the game shows as much is a guess. */
const SHORT_PIECE = 200;
const GRID = 100;
const snap = (value: number) => Math.round(value / GRID) * GRID;

/** One end of the line being drawn: on a connector, or loose. */
interface Tip {
  connector?: Connector;
  position: Vec3;
  turns: number;
  /** What holds up a loose end. */
  stand?: Stand | undefined;
  guides?: Guide[] | undefined;
}

/** A new pole moves with the arrow keys. One that stands already stays where it is. */
const nudged = (stand: Stand, by: Vec3 | undefined): Stand =>
  by && stand.template ? { ...stand, at: { ...stand.at, translation: add(stand.at.translation, by) } } : stand;

interface Build extends LineResult {
  tips: [Tip, Tip];
  /** The connectors its two ends are on. Missing where an end is loose. */
  joins: Joins;
  /** The supports that were put up. */
  supports: string[];
}

type NewName = (oldName: string) => string;

/** Free names that are the same for every preview of one blueprint, because looking for them is slow. */
function previewNames(blueprint: Blueprint): () => NewName {
  let source: NewName | undefined;
  const names: string[] = [];
  return () => {
    let next = 0;
    return (oldName) => {
      source ??= nameSource(blueprint);
      const number = (names[next++] ??= /\d+$/.exec(source(oldName))![0]);
      return oldName.replace(/_\d+$/, '') + `_${number}`;
    };
  };
}

/** The side of a floor hole that a line to `other` is on. */
const sideOf = (other: Tip, { kind, hole, position }: Connector) =>
  kind === 'pipe' ? hole!.free[0]! : other.position.z > position.z ? 'Top' : 'Bottom';

/** Ties the ends of a new line that are in floor holes to them. */
const tieEnds = ({ blueprint, id }: LineResult, tips: readonly [Tip, Tip]): Blueprint =>
  tips.reduce(
    (result, { connector }, end) =>
      connector?.hole ? tieToHole(result, id, end as 0 | 1, connector.hole.id, sideOf(tips[1 - end]!, connector)) : result,
    blueprint,
  );

const EAST: Vec3 = { x: 1, y: 0, z: 0 };

/** Draws one belt, lift, pipe, hypertube, rail or power line after another, two clicks each. */
export class LineDrawer implements Drawer {
  private start: Tip | undefined;
  /** The loose end whose pole is being raised, as an extra step (AdjustStartingPole and AdjustPole). */
  private raising: Tip | undefined;
  private turns = 0;
  private modeIndex = 0;
  /** Pointers move far more often than the outcome changes, so the last answers are kept. */
  private known: { blueprint: Blueprint; start: Tip | undefined; free: Connector[]; targets: Connector[]; names: () => NewName } | undefined;
  private shown: { key: string; targets: Connector[]; preview: Preview } | undefined;

  constructor(
    readonly template: PartTemplate,
    readonly kind: DrawKind,
    private templates: PartTemplate[] = [],
  ) {}

  /** Undefined for a part that is placed as a whole. */
  static for(template: PartTemplate, templates: PartTemplate[]): LineDrawer | undefined {
    const kind = drawKind(template);
    return kind && new LineDrawer(template, kind, templates);
  }

  get isRaising(): boolean {
    return this.raising !== undefined;
  }
  get isStarted(): boolean {
    return this.start !== undefined || this.raising !== undefined;
  }

  get hint(): string {
    if (this.raising) return "Point up or down for the pole's height, then click.";
    const other = hasMarks(this.template.typePath) ? ', or one of another Mk. to change it' : '';
    if (this.kind === 'power')
      return this.start ? 'Click a power connector, or a surface for a new pole, to end.' : `Click a power connector to start${other}.`;
    if (this.kind === 'lift')
      return this.start ? 'Point up or down for the height, then click.' : `Click a belt connector or the floor to start${other}.`;
    if (this.kind === 'rail' && this.start) return 'Click where it should end. Hold Ctrl for a straight track.';
    return this.start ? 'Click where it should end.' : `Click a connector, the floor or a wall to start${other}.`;
  }

  get modes(): string[] {
    return MODES[this.kind] ?? [];
  }

  get mode(): string | undefined {
    return this.modes[this.modeIndex];
  }

  nextMode(): void {
    if (this.mode) this.modeIndex = (this.modeIndex + 1) % this.modes.length;
  }

  rotate(steps: number): void {
    this.turns += steps;
  }

  back(): boolean {
    const had = this.isStarted;
    const isRaisingEnd = this.start && this.raising;
    this.raising = undefined;
    if (isRaisingEnd) return true;
    this.start = undefined;
    this.turns = 0;
    return had;
  }

  private reset(): void {
    this.start = this.raising = undefined;
    this.turns = 0;
  }

  targets(blueprint: Blueprint): Connector[] {
    if (this.known?.blueprint === blueprint && this.known.start === this.start) return this.known.targets;
    const { kind } = this;
    const taken = endsInHoles(blueprint);
    const all = [
      // Only a lift goes straight up or down from a part.
      ...freeConnectors(blueprint, kind === 'lift' ? 'belt' : kind).filter(({ id, turn }) => !taken.has(id) && (kind === 'lift' || turn === undefined)),
      ...(kind === 'lift' || kind === 'pipe' ? holeConnectors(blueprint, kind) : []),
      ...(kind === 'rail' ? branchConnectors(blueprint) : []),
    ];
    // Undo, for one, can take away what the line started on, or move it.
    if (this.start?.connector) {
      const { id: started, branch, partId, position } = this.start.connector;
      const connector = branch === 'middle'
        ? this.middle(blueprint, partId, position)?.find(({ id }) => id === started)
        : all.find(({ id }) => id === started);
      if (connector) this.start = { ...this.start, connector, position: connector.position };
      else this.reset();
    }
    const { start } = this;
    const targets = all.filter(
      (connector) =>
        !start ||
        ((!start.connector || canJoin(start.connector, connector)) &&
          (this.kind !== 'lift' || this.sharesColumn(start, connector))),
    );
    this.known = { blueprint, start, free: all, targets, names: previewNames(blueprint) };
    return targets;
  }

  private sharesColumn(start: Tip, connector: Connector): boolean {
    const [a, b] = [this.column(start), this.column({ connector, position: connector.position, turns: 0 })];
    return Math.hypot(a.x - b.x, a.y - b.y) < 2;
  }

  preview(blueprint: Blueprint, aim: DrawAim, context: RulesContext): Preview {
    const targets = this.targets(blueprint);
    const tip = this.tip(blueprint, aim, context);
    const end = this.kind === 'lift' && this.start && !aim.connector
      ? this.riseTo(this.start, aim)
      : [tip?.position, tip?.connector?.id, tip?.stand?.at, tip?.stand?.out];
    const upgraded = !this.isStarted && !aim.connector && aim.partId;
    const refused = this.isStarted && !tip ? aim.point : aim.point !== undefined;
    const key = JSON.stringify([end, this.turns, this.mode, aim.fine, this.isStarted, upgraded, refused]);
    if (this.shown?.key !== key || this.shown.targets !== targets)
      this.shown = { key, targets, preview: { ...this.previewAt(blueprint, aim, tip, context), turns: upgraded ? undefined : this.turnsWhat(aim, tip) } };
    return tip?.guides?.length ? { ...this.shown.preview, guides: tip.guides } : this.shown.preview;
  }

  private turnsWhat({ connector }: DrawAim, tip: Tip | undefined): Preview['turns'] {
    if (this.kind === 'lift' && this.start) return connector ? undefined : 'the end';
    if (!tip || (tip.connector && tip.connector.turn === undefined)) return undefined;
    return this.kind === 'power' ? 'the new pole' : 'the end';
  }

  private previewAt(blueprint: Blueprint, aim: DrawAim, tip: Tip | undefined, context: RulesContext): Preview {
    const partOf = (source: Blueprint, id: string | undefined) =>
      source.objects.find((object) => object.instanceName === id) as SaveEntity | undefined;
    if (!this.start) {
      const upgrade = this.upgrade(blueprint, aim);
      if (upgrade) {
        const part = partOf(upgrade.blueprint, upgrade.ids[0]);
        return part ? { part, replaces: aim.partId, issues: [] } : { issues: [], message: upgrade.notes[0]!.message };
      }
      if (!tip && aim.point) return { issues: [], message: this.whyNot(aim) };
      if (!tip || this.kind !== 'lift') return this.previewSupport(blueprint, tip, context);
    }
    // Copying every part for each move of the pointer is slow, so the new ones are made in an empty blueprint.
    // Their own joints say what they are joined to, so the neighbours can be checked as they were.
    const nothing = { ...blueprint, objects: [] };
    const build = this.start
      ? this.build(nothing, aim, tip, this.known!.names())
      // Before the first click, a lift is as low as it can be.
      : this.buildLift(nothing, tip!, { ...aim, connector: undefined, heightOver: ({ z }) => z + 1 }, this.known!.names(), 0);
    if (typeof build === 'string') return this.previewRefused(blueprint, aim, tip, build);
    const added = toPlacedParts(build.blueprint);
    const parts = [...toPlacedParts(blueprint), ...added];
    const part = partOf(build.blueprint, build.id)!;
    // Where the arms of a power tower are can't be told in an empty blueprint.
    const wires = this.kind === 'power' && towerWires(blueprint, build.joins[0]!, build.joins[1]!);
    if (wires) setWires(part, wires);
    return {
      part,
      also: build.supports.map((id) => partOf(build.blueprint, id)!),
      issues: rules
        .check(added, { ...context, parts })
        .filter(({ partId, severity }) => partId === build.id || severity === 'error'),
    };
  }

  /** The pole for the first end, and a short piece of the line, which shows the connector or the pole it will start from. */
  private previewSupport(blueprint: Blueprint, tip: Tip | undefined, context: RulesContext): Preview {
    if (!tip) return { issues: [] };
    const { rotation, heading } = tip.stand ? faceLine(tip.stand, EAST, tip.turns) : { rotation: undefined, heading: tip.connector?.facing };
    const piece = heading && this.shortPiece(blueprint, tip, heading);
    const support = tip.stand && supportPart(tip.stand);
    if (!support) return { ...(piece && { part: piece }), issues: [] };
    const transform = { ...tip.stand!.at, rotation: rotation! };
    const { typePath } = support;
    const issues = rules.check([{ id: '', typePath, transform }], context).filter(({ severity }) => severity === 'error');
    return { part: { ...support.part, transform } as SaveEntity, ...(piece && { also: [piece] }), issues };
  }

  /** A line that can't end where the player points still goes there, so that they see what they are holding. */
  private previewRefused(blueprint: Blueprint, aim: DrawAim, tip: Tip | undefined, message: string): Preview {
    const { start } = this;
    const to = tip?.position ?? aim.point;
    if (!start || !to) return { issues: [], message };
    const gap = subtract(to, start.position);
    const heading = start.connector?.facing ?? (start.stand ? faceLine(start.stand, gap, start.turns).heading : EAST);
    const part = this.shortPiece(blueprint, start, heading, distance(to, start.position) < SHORT_PIECE ? undefined : gap);
    return part ? { part, issues: [{ partId: part.instanceName, severity: 'error', message }] } : { issues: [], message };
  }

  /** Goes straight ahead, or bends over a gap. */
  private shortPiece(blueprint: Blueprint, { connector, position }: Tip, heading: Vec3, gap?: Vec3): SaveEntity | undefined {
    if (this.kind !== 'belt' && this.kind !== 'pipe' && this.kind !== 'hyper') return undefined;
    const length = gap ? Math.hypot(gap.x, gap.y, gap.z) : SHORT_PIECE;
    const leave = { x: heading.x * length, y: heading.y * length, z: heading.z * length };
    const arrive = gap ?? leave;
    const route = [
      { location: position, arriveTangent: leave, leaveTangent: leave },
      { location: add(position, arrive), arriveTangent: arrive, leaveTangent: arrive },
    ];
    const { blueprint: made, id } = addSpline(
      { ...blueprint, objects: [] }, this.template, connector?.flow === 'input' ? backwards(route)! : route, [undefined, undefined], this.known!.names(),
    );
    return made.objects.find((object): object is SaveEntity => object.instanceName === id);
  }

  private upgrade(blueprint: Blueprint, { connector, partId }: DrawAim) {
    // An open end nearby is more likely what is pointed at.
    return this.isStarted || connector ? undefined : upgradeLine(blueprint, this.template.typePath, partId);
  }

  click(blueprint: Blueprint, aim: DrawAim, context: RulesContext): { blueprint?: Blueprint; message?: string } {
    this.targets(blueprint);
    const upgrade = this.upgrade(blueprint, aim);
    if (upgrade) return upgrade.ids.length ? { blueprint: upgrade.blueprint } : { message: upgrade.notes[0]!.message };

    const tip = this.tip(blueprint, aim, context);
    if (!this.raising && tip?.stand && tip.stand.heights.length > 1) {
      // No height would make this right.
      if (this.start && Math.hypot(tip.position.x - this.start.position.x, tip.position.y - this.start.position.y) < 1)
        return { message: TOO_NEAR };
      this.raising = tip;
      return {};
    }
    if (!this.start) {
      if (!tip) return { message: this.whyNot(aim) };
      this.start = tip;
      this.raising = undefined;
      this.turns = 0;
      return {};
    }
    const { issues, message } = this.previewAt(blueprint, aim, tip, context);
    const refused = message ?? issues.find(({ severity }) => severity === 'error')?.message;
    if (refused !== undefined) return { message: refused };
    const build = this.build(blueprint, aim, tip);
    if (typeof build === 'string') return { message: build };

    const done = build.blueprint;
    const loose = this.kind === 'lift' ? undefined : build.tips.find((end) => end !== this.start && !end.connector);
    this.reset();
    if (loose) {
      // Carry on from the loose end, as a longer run is built in pieces.
      const end = build.tips.indexOf(loose) as 0 | 1;
      const name = build.joins[end] ?? endOf(done, build.id, end);
      const connector = freeConnectors(done, this.kind as LineKind).find(({ id }) => id === name);
      if (connector) this.start = { connector, position: connector.position, turns: 0 };
    }
    return { blueprint: done };
  }

  /** What the pointer is on, or the end whose pole is being raised. */
  private tip(blueprint: Blueprint, aim: DrawAim, context: RulesContext): Tip | undefined {
    if (this.raising) {
      const stand = nudged(raised(this.raising.stand!, aim.heightOver(this.raising.position)), aim.nudge);
      return { stand, position: endOn(stand), turns: this.turns };
    }
    const connector = aim.connector ?? this.nearestOn(blueprint, aim);
    if (connector) return { connector, position: connector.position, turns: connector.turn === undefined ? 0 : this.turns };
    const middle = this.kind === 'rail' && aim.point ? this.middle(blueprint, aim.partId, aim.point)?.[0] : undefined;
    if (middle) return { connector: middle, position: middle.position, turns: 0 };
    // A power line brings a pole for its second end only.
    if (!aim.point || (this.kind === 'power' && (!this.start || this.takesWires(blueprint, aim.partId)))) return undefined;
    const found = findStand(this.kind, this.templates, blueprint, aim, context, this.firstOf());
    const waiting = found && !found.template && this.endingOn(blueprint, found);
    if (waiting) return { connector: waiting, position: waiting.position, turns: 0 };
    if (found) {
      const lined = found.template && this.linedUp(found.template.typePath, found.at, subtract(endOn(found), found.at.translation), aim, context);
      const stand = nudged(lined ? { ...found, at: lined.transform } : found, aim.nudge);
      return { stand, position: endOn(stand), turns: this.turns, guides: lined?.guides };
    }
    if (this.kind !== 'lift' && this.kind !== 'rail') return undefined;
    const { x, y, z } = aim.point;
    // Heights settle on whole centimetres, because pointer hits carry rounding noise.
    const spot = { x: snap(x), y: snap(y), z: Math.round(z) + CLEARANCE[this.kind] };
    const at = { translation: spot, rotation: yaw(this.turns * TURN_STEP[this.kind]), scale3d: { x: 1, y: 1, z: 1 } };
    const lined = this.kind === 'lift' && !this.start ? this.linedUp(this.template.typePath, at, { x: 0, y: 0, z: 0 }, aim, context) : undefined;
    const position = lined?.transform.translation ?? spot;
    return { position: aim.nudge ? add(position, aim.nudge) : position, turns: this.turns, guides: lined?.guides };
  }

  /** With Ctrl, a loose end lines up with connections that it can go straight to, with where the line starts, and with poles and machines. */
  private linedUp(typePath: string, transform: Transform, offset: Vec3, { point, partId, fine }: DrawAim, context: RulesContext) {
    if (!fine || !point || this.kind === 'rail') return undefined;
    const { connector, position } = this.start ?? {};
    const flow = connector?.flow ?? 'any';
    return guideEnd({ id: '', typePath, transform }, point, {
      kind: this.kind === 'lift' ? 'belt' : this.kind,
      direction: flow,
      offset,
      start: position && { at: position, ...(connector && this.kind !== 'power' && { out: connector.facing }), ...(connector && { partId: connector.partId }) },
    }, { ...context, hit: { point, ...(partId !== undefined && { partId }) } });
  }

  private middle(blueprint: Blueprint, partId: string | undefined, point: Vec3) {
    return partId === undefined || !railways.canBranch ? undefined : middleOf(toPlacedParts(blueprint).find(({ id }) => id === partId), point);
  }

  /** At a joint or in the middle of a track, a new one goes on in either direction: the one that leads to its other end. */
  private towards(tip: Tip, goal: Vec3): Tip {
    const { connector } = tip;
    if (!connector || this.kind !== 'rail') return tip;
    const leads = ({ facing }: Connector) => {
      const gap = subtract(goal, connector.position);
      return facing.x * gap.x + facing.y * gap.y + facing.z * gap.z >= 0;
    };
    if (leads(connector)) return tip;
    const others = connector.branch === 'middle'
      ? [{ ...connector, id: connector.id.replace(/[01]$/, (end) => String(1 - Number(end))), facing: { x: -connector.facing.x, y: -connector.facing.y, z: -connector.facing.z } }]
      : this.known!.free.filter(({ id, position }) => id !== connector.id && distance(position, connector.position) < 1);
    const other = others.find(leads);
    return other ? { ...tip, connector: other } : tip;
  }

  /** The free end of a line that a standing support already holds. The new line joins it, also where the two don't fit, so that it is refused. */
  private endingOn(blueprint: Blueprint, stand: Stand): Connector | undefined {
    this.targets(blueprint);
    const spot = endOn(stand);
    return this.known!.free.find(({ id, position }) => id !== this.start?.connector?.id && distance(position, spot) < 1);
  }

  /** A wire goes to whichever connector is closest on the part that is pointed at. */
  private nearestOn(blueprint: Blueprint, { point, partId }: DrawAim): Connector | undefined {
    if (this.kind !== 'power' || !point || !partId) return undefined;
    return this.targets(blueprint).filter((target) => target.partId === partId).sort((a, b) => awayFrom(point, a) - awayFrom(point, b))[0];
  }

  private takesWires(blueprint: Blueprint, partId: string | undefined): boolean {
    const part = partId && blueprint.objects.find(({ instanceName }) => instanceName === partId);
    return Boolean(part && catalog.get(part.typePath)?.connections?.some(({ kind, hidden }) => kind === 'power' && !hidden));
  }

  /** What a power line comes from. Its poles are made like that one. */
  private firstOf(): SaveEntity | undefined {
    const id = this.kind === 'power' ? this.start?.connector?.partId : undefined;
    return id === undefined ? undefined : this.known?.blueprint.objects.find((object): object is SaveEntity => object.instanceName === id);
  }

  /** A new pole is turned like the one its line comes from, in eighths of a turn. */
  private turnOfFirst(): number {
    const first = this.firstOf();
    return first && placementOf(first.typePath)?.hologram === 'FGPowerPoleHologram' ? Math.round(yawOf(first.transform.rotation) / 45) : 0;
  }

  private whyNot({ point }: DrawAim): string {
    if (!point) return this.hint;
    if (this.kind === 'power' && !this.start) return 'A power line has to start at a power connector.';
    return this.kind === 'power' ? 'No power line can go here.' : 'Nothing can hold it up here.';
  }

  private build(blueprint: Blueprint, aim: DrawAim, end: Tip | undefined, newName = nameSource(blueprint)): Build | string {
    let start = this.start!;
    if (this.kind === 'lift') return this.buildLift(blueprint, start, aim, newName);
    if (!end) return this.whyNot(aim);
    [start, end] = [this.towards(start, end.position), this.towards(end, start.position)];
    const isStraightTrack = this.kind === 'rail' && aim.fine && !end.connector;
    if (isStraightTrack && start.connector) {
      const { position, facing } = start.connector;
      const gap = subtract(end.position, position);
      const ahead = Math.max(0, gap.x * facing.x + gap.y * facing.y + gap.z * facing.z);
      end = { ...end, position: add(position, { x: facing.x * ahead, y: facing.y * ahead, z: facing.z * ahead }) };
    }
    if (end.connector && start.connector && !canJoin(start.connector, end.connector))
      return "These two connectors don't fit together.";

    // Items flow from the first end to the second, so a belt drawn from an input runs backwards.
    const isReversed = start.connector?.flow === 'input' || end.connector?.flow === 'output';
    const tips: [Tip, Tip] = isReversed ? [end, start] : [start, end];
    const [from, to] = tips;
    const gap = subtract(to.position, from.position);
    const reach = Math.hypot(gap.x, gap.y, gap.z);
    if (reach < 1) return TOO_NEAR;
    if (this.kind === 'power') {
      const { blueprint: held, supports, joins } = this.addSupports(blueprint, tips, (tip, stand) => faceLine(stand, EAST, tip.turns + (stand.follows ? this.turnOfFirst() : 0)), newName);
      const [a, b] = [{ id: joins[0]!, position: from.position }, { id: joins[1]!, position: to.position }];
      return { ...addWire(held, this.template, a, b, newName), tips, joins, supports };
    }

    const along = Math.round(Math.atan2(gap.y, gap.x) / (Math.PI / 2)) * 90;
    // In Straight mode, the loose end is turned so that square corners lead to it from the other end.
    const loose = this.mode !== 'Straight' ? undefined : [end, start].find(({ connector }) => !connector);
    const face = (tip: Tip, stand: Stand): Facing => {
      if (tip !== loose) return faceLine(stand, gap, tip.turns);
      const other = tip === from ? heading(to, true) : heading(from, false);
      return faceLine(stand, squareHeading(other, gap, this.radius), tip.turns, true);
    };
    const heading = (tip: Tip, isGoal: boolean): Vec3 => {
      if (tip.connector) {
        const { x, y, z } = tip.connector.facing;
        return isGoal ? { x: -x, y: -y, z: -z } : { x, y, z };
      }
      if (tip.stand) return face(tip, tip.stand).heading;
      const angle = ((along + tip.turns * TURN_STEP[this.kind]) * Math.PI) / 180;
      return { x: Math.cos(angle), y: Math.sin(angle), z: 0 };
    };
    const headings: [Vec3, Vec3] = [heading(from, false), heading(to, true)];
    if (isStraightTrack) headings.fill({ x: gap.x / reach, y: gap.y / reach, z: gap.z / reach });
    if (loose && !loose.stand) {
      const i = tips.indexOf(loose);
      headings[i] = rotate(yaw(loose.turns * 90), squareHeading(headings[1 - i]!, gap, this.radius));
    }
    const ends: [End, End] = [
      { position: from.position, heading: headings[0] },
      { position: to.position, heading: headings[1] },
    ];
    const route = this.route(...ends, isReversed);
    if (!route) return `There is no room for the bends of this ${BENDS[this.kind]} here.`;
    if (this.kind === 'rail') return this.buildTrack(blueprint, tips, route, newName);
    const { blueprint: held, supports, joins } = this.addSupports(blueprint, tips, face, newName);
    const added = addSpline(held, this.template, route, joins, newName);
    return { ...added, blueprint: tieEnds(added, tips), tips, joins, supports };
  }

  /** A track that starts or ends on another one cuts it in two there, and brings a switch control. */
  private buildTrack(blueprint: Blueprint, tips: [Tip, Tip], route: RoutePoint[], newName: NewName): Build | string {
    const isPreview = blueprint.objects.length === 0;
    const branches = tips.flatMap(({ connector }) => (connector?.branch ? [connector] : []));
    const [a, b] = branches;
    if (a?.branch === 'middle' && b?.branch === 'middle' && a.partId === b.partId) {
      const track = toPlacedParts(this.known!.blueprint).find(({ id }) => id === a.partId);
      if (!canCutTwice(track, a.position, b.position)) return CUT_TOO_SHORT;
    }
    let result = blueprint;
    if (!isPreview) for (const { branch, position } of branches) if (branch === 'middle') result = cutTrackAt(result, position, newName);
    const cut = result;
    const joins = tips.map(({ connector }) => connector && (isPreview ? connector.id : endNow(blueprint, cut, connector))) as [string | undefined, string | undefined];
    if (tips.some(({ connector }, i) => connector && !joins[i])) return CUT_TOO_SHORT;
    const added = addSpline(result, this.template, route, joins, newName);
    result = added.blueprint;
    const supports: string[] = [];
    for (const connector of branches) {
      if (!isPreview) result = sortBranches(result, endNow(blueprint, cut, connector)!);
      const control = addSwitchControl(result, this.templates, connector, this.known!.blueprint, newName);
      result = control.blueprint;
      if (control.id) supports.push(control.id);
    }
    return { blueprint: result, id: added.id, tips, joins, supports };
  }

  private get radius(): number {
    if (this.kind === 'belt') return BELT_BEND_RADIUS;
    return this.kind === 'hyper' ? HYPERTUBE_BEND_RADIUS : PIPE_BEND_RADIUS;
  }

  private route(from: End, to: End, isReversed: boolean) {
    const { kind, mode, radius } = this;
    if (kind === 'rail') return routeRail(from, to);
    if (mode === 'Curve') return routeCurve(from, to);
    if (mode === 'Straight') return routeStraight(from, to, kind === 'belt' ? 'belt' : 'pipe', radius);
    if (kind === 'belt') return routeBelt(from, to);
    if (mode === 'Auto 2D') return route2D(from, to);
    if (mode === 'Noodle') return routeNoodle(from, to);
    if (mode !== 'Horizontal to Vertical') return routePipe(from, to, radius);
    // It is level with the end that was clicked first, whichever way the pipe runs.
    if (isReversed) return backwards(routeHorizontalToVertical(turnedRound(to), turnedRound(from), radius));
    return routeHorizontalToVertical(from, to, radius);
  }

  /** The vertical line a lift stands on: a little out from its connector. */
  private column({ connector, position }: Tip): Vec3 {
    if (!connector || connector.hole) return position;
    const { x, y } = connector.facing;
    return { x: position.x + x * connector.liftReach, y: position.y + y * connector.liftReach, z: position.z };
  }

  /**
   * How far up a lift goes for where the player points, in whole metres. From a floor hole they count from the floor's
   * face, and stay clear of the lowest the game builds. From a splitter or merger on a lift there is only one way.
   */
  private riseTo(start: Tip, aim: DrawAim): number {
    const base = this.column(start);
    const rise = aim.heightOver(base) - base.z;
    const { hole, turn, facing } = start.connector ?? {};
    if (!hole) {
      // Its foot is over the floor, so whoever still points at the floor hasn't pointed down yet.
      const way = turn === undefined ? (snap(rise) <= -LIFT_LOWEST_SEEN ? -1 : 1) : Math.sign(facing!.z);
      return way * Math.max(LIFT_LOWEST_SEEN, snap(rise * way));
    }
    const goesUp = hole.free.length === 1 ? hole.free[0] === 'Top' : rise > 0;
    const above = snap((goesUp ? rise : -rise) - hole.thickness / 2);
    return goesUp ? hole.thickness / 2 + Math.max(100, above) : -hole.thickness / 2 - Math.max(200, above);
  }

  private buildLift(blueprint: Blueprint, start: Tip, aim: DrawAim, newName: NewName, turns = this.turns): Build | string {
    const base = this.column(start);
    // Each end of a lift faces what it joins. A loose top faces straight ahead.
    const facing = (tip: Tip) => {
      const { x, y } = tip.connector!.facing;
      return yaw((Math.atan2(-y, -x) * 180) / Math.PI);
    };
    // Where a lift goes straight on, it can be turned like a loose end, but stays square to what it joins.
    const startTurn = start.connector && start.connector.turn === undefined
      ? facing(start)
      : yaw((start.connector?.turn ?? 0) + start.turns * TURN_STEP.lift);
    const ahead = yawOf(startTurn) + 180 + turns * TURN_STEP.lift;
    const squareTo = (turn: number) => turn + Math.round((ahead - turn) / 90) * 90;
    let end: Tip;
    let endTurn: Quat;
    if (aim.connector && this.sharesColumn(start, aim.connector)) {
      end = { connector: aim.connector, position: aim.connector.position, turns: 0 };
      endTurn = aim.connector.turn === undefined ? facing(end) : yaw(squareTo(aim.connector.turn));
    } else {
      end = { position: { ...base, z: base.z + this.riseTo(start, aim) }, turns };
      endTurn = yaw(ahead);
    }
    const isSettled = [start, end].some(({ connector }) => connector && connector.flow !== 'any');
    const isReversed = isSettled
      ? start.connector?.flow === 'input' || end.connector?.flow === 'output'
      : this.mode === 'Reversed';
    const tips: [Tip, Tip] = isReversed ? [end, start] : [start, end];
    const [bottomTurn, topTurn] = isReversed ? [endTurn, startTurn] : [startTurn, endTurn];
    const rise = tips[1].position.z - tips[0].position.z;
    const isUpright = ({ connector }: Tip) => connector?.turn !== undefined && !connector.hole;
    const isBehind = tips.some((tip, i) => isUpright(tip) && (tips[1 - i]!.position.z - tip.position.z) * tip.connector!.facing.z < 0);
    if (Math.abs(rise) < GRID || isBehind) return 'Point higher or lower.';
    if (tips.some(({ connector }, i) => connector?.hole && !connector.hole.free.includes(sideOf(tips[1 - i]!, connector))))
      return 'There already is a lift on this side of the floor hole.';
    const place = { translation: { ...base, z: tips[0].position.z }, rotation: bottomTurn, scale3d: { x: 1, y: 1, z: 1 } };
    const top = { translation: { x: 0, y: 0, z: rise }, rotation: multiply(inverse(bottomTurn), topTurn) };
    const joins: Joins = [joinOf(tips[0].connector), joinOf(tips[1].connector)];
    const added = addLift(blueprint, this.template, place, top, joins, newName);
    const tied = tieEnds(added, tips);
    return { ...added, blueprint: isUpright(tips[1]) ? withoutHead(tied, added.id, 1) : tied, tips, joins, supports: [] };
  }

  /** Puts up what holds the loose ends, each turned as `face` says. */
  private addSupports(blueprint: Blueprint, tips: [Tip, Tip], face: (tip: Tip, stand: Stand) => Facing, newName: NewName) {
    const supports: string[] = [];
    const joins = tips.map((tip) => {
      const { connector, stand } = tip;
      const support = stand && supportPart(stand);
      if (!support) return joinOf(connector);
      const added = addPart(blueprint, support, { ...stand.at, rotation: face(tip, stand).rotation }, newName);
      const [id] = added.ids as [string];
      blueprint = added.blueprint;
      supports.push(id);
      // A wire joins its pole. The others only rest on theirs.
      return this.kind === 'power' ? freeConnectors(blueprint, 'power').find(({ partId }) => partId === id)?.id : undefined;
    }) as [string | undefined, string | undefined];
    return { blueprint, supports, joins };
  }
}

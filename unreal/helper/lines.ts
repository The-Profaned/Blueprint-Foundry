import type { Blueprint, SaveEntity, Vec3 } from '../../src/blueprint/types';
import { BeamDrawer } from '../../src/editor/beams';
import { awayFrom, type Connector } from '../../src/editor/connectors';
import { LineDrawer, type DrawAim, type Drawer } from '../../src/editor/drawing';
import { distance, subtract } from '../../src/editor/math';
import type { PartTemplate } from '../../src/editor/operations';
import { hologramState, type HologramState } from '../../src/feel/hologram';
import type { Guide, RulesContext } from '../../src/rules';
import { isBeam, isLift } from '../../src/rules/families';

/** Where the player points while a line is in hand. */
export interface LineAim {
  ray: { origin: Vec3; direction: Vec3 };
  /** What the ray hits, and the part it belongs to. */
  point?: Vec3 | undefined;
  part?: string | undefined;
  /** The way the surface there faces. */
  normal?: Vec3 | undefined;
  fine?: boolean | undefined;
  /** How far the end was moved with the arrow keys while it is locked. */
  nudge?: Vec3 | undefined;
}

export interface LineLook {
  /** What the next click does, and the wheel and the right button. */
  hint: string;
  mode?: string;
  modes: readonly string[];
  started: boolean;
  state: HologramState;
  /** Why nothing can be built like this. */
  message?: string;
  /** The hologram: the line, or the pole for its first end, and the poles that are built with it. */
  parts: SaveEntity[];
  /** The placed line that the hologram stands in for. */
  replaces?: string;
  /** The connectors that make sense to click next. */
  targets: Vec3[];
  guides: Guide[];
}

/** How near the middle of the screen a connector is picked, in radians. As wide as the web editor's 22 pixels. */
const PICK_ANGLE = 0.025;
/** Connectors further than this behind what the ray hits are hidden, in cm. Those on the near side can lie a little inside the part. */
const HIDDEN_DEPTH = 100;
/** How near the pointer the end of a belt or pipe must be, in cm. Other parts give their nearest connector from anywhere. */
const LINE_END_REACH = 300;
/** The same for a lift while one is in hand, whose shaft has to stay free to point at for another mark. */
const LIFT_END_REACH = 150;

/** Draws belts, lifts, pipes, hypertubes, rails, power lines and beams, one end at a time. */
export class Line {
  private constructor(
    private readonly drawer: Drawer,
    private readonly isLift: boolean,
  ) {}

  /** Undefined for a part that is placed as a whole. */
  static for(template: PartTemplate, templates: PartTemplate[]): Line | undefined {
    const drawer = isBeam(template.typePath) ? new BeamDrawer(template) : LineDrawer.for(template, templates);
    return drawer && new Line(drawer, isLift(template.typePath));
  }

  look(blueprint: Blueprint, aim: LineAim, context: RulesContext): LineLook {
    const targets = this.drawer.targets(blueprint);
    const { part, also = [], replaces, guides = [], turns, issues, message } = this.drawer.preview(blueprint, this.toDrawAim(blueprint, aim, targets), context);
    const { hint, mode, modes, isStarted } = this.drawer;
    const why = message ?? issues.find(({ severity }) => severity === 'error')?.message ?? issues[0]?.message;
    return {
      hint: `${hint} ${turns ? `The wheel turns ${turns}, right click` : 'Right click'} goes back.`,
      ...(mode !== undefined && { mode }),
      modes,
      started: isStarted,
      state: part || !message ? hologramState(issues) : 'blocked',
      ...(why !== undefined && { message: why }),
      parts: part ? [part, ...also] : also,
      ...(replaces !== undefined && { replaces }),
      targets: targets.map(({ position }) => position),
      guides,
    };
  }

  /** The first click sets one end. The second gives back the changed blueprint, or says why it can't. */
  click(blueprint: Blueprint, aim: LineAim, context: RulesContext): { blueprint?: Blueprint; message?: string } {
    return this.drawer.click(blueprint, this.toDrawAim(blueprint, aim, this.drawer.targets(blueprint)), context);
  }

  rotate(steps: number): void {
    this.drawer.rotate(steps);
  }
  nextMode(): void {
    this.drawer.nextMode();
  }
  /** Whether the next click sets the height of a new pole. */
  get isRaising(): boolean {
    return this.drawer.isRaising ?? false;
  }
  /** Forgets the first end. Returns false if there was none. */
  back(): boolean {
    return this.drawer.back();
  }

  private toDrawAim(blueprint: Blueprint, { ray, point, part, normal, fine = false, nudge }: LineAim, targets: Connector[]): DrawAim {
    return {
      connector: pick(blueprint, { ray, point, part }, targets, this.isLift),
      point,
      partId: part,
      normal,
      fine,
      nudge,
      ray,
      heightOver: (column) => heightOver(column, ray),
    };
  }
}

/** The connector pointed at, or else the nearest one on the part pointed at, as the game's holograms snap. */
function pick(blueprint: Blueprint, { ray, point, part }: LineAim, targets: Connector[], isLiftInHand: boolean): Connector | undefined {
  let best: Connector | undefined;
  let nearest = PICK_ANGLE;
  const seen = point ? distance(point, ray.origin) + HIDDEN_DEPTH : Infinity;
  for (const target of targets) {
    const { x, y, z } = subtract(target.position, ray.origin);
    const along = x * ray.direction.x + y * ray.direction.y + z * ray.direction.z;
    if (along <= 0 || along > seen) continue;
    // The two sides of a floor hole are in one line when seen from straight above or below.
    const { hole, kind, facing } = target;
    if (hole && kind === 'pipe' && facing.x * ray.direction.x + facing.y * ray.direction.y + facing.z * ray.direction.z > 0) continue;
    const angle = Math.acos(Math.min(1, along / Math.hypot(x, y, z)));
    if (angle < nearest) [nearest, best] = [angle, target];
  }
  if (best || !point || !part) return best;

  const owner = blueprint.objects.find((object) => object.instanceName === part);
  const { mSplineData, mTopTransform, mRailroadTrack } = owner?.properties ?? {};
  // A train platform has its rails on a part of its own, which its outline hides from most sides.
  const rails: string | undefined = mRailroadTrack?.value?.pathName;
  let reach = mSplineData ? LINE_END_REACH : mTopTransform ? (isLiftInHand ? LIFT_END_REACH : LINE_END_REACH) : Infinity;
  for (const target of targets) {
    const away = awayFrom(point, target);
    if ((target.partId === part || target.partId === rails) && away < reach) [reach, best] = [away, target];
  }
  return best;
}

/** How high the ray passes the vertical line through a point. */
export function heightOver(column: Vec3, { origin, direction }: LineAim['ray']): number {
  const flat = direction.x ** 2 + direction.y ** 2;
  // Looking straight up or down, every height is seen alike.
  if (flat < 1e-9) return column.z;
  const along = Math.max(0, ((column.x - origin.x) * direction.x + (column.y - origin.y) * direction.y) / flat);
  return origin.z + along * direction.z;
}

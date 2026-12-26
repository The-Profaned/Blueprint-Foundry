import { describe, expect, it } from 'vitest';
import { swatchPath } from '../blueprint/swatches';
import { catalog } from '../catalog';
import { materialId } from '../editor/materials';
import {
  act,
  buttonAction,
  choose,
  fly,
  hologramState,
  keyAction,
  look,
  MAX_MARKED,
  newSession,
  Sweep,
  sweepOver,
  wheelAction,
  type Aim,
  type Flight,
  type Session,
} from './index';

const press = (session: Session, code: string, aim?: Aim, keys = {}) =>
  act(session, keyAction({ code, ctrlKey: false, altKey: false, ...keys })!, aim).session;
const click = (session: Session, aim?: Aim, button = 0) => act(session, buttonAction(button)!, aim);
const wall = { kind: 'part', typePath: 'wall' } as const;
const building = () => choose(newSession(), wall);

describe('building', () => {
  it('goes from the menu to a hologram and back on right click', () => {
    const menu = press(newSession(), 'KeyQ');
    expect(menu.mode).toEqual({ kind: 'menu', tab: 'build' });
    const held = choose(menu, wall);
    expect(click(held).effect).toEqual({ type: 'place' });
    expect(click(held, undefined, 2).session.mode).toEqual({ kind: 'menu', tab: 'build' });
    expect(press(menu, 'KeyQ').mode).toEqual({ kind: 'look' });
  });

  it('turns with the wheel', () => {
    const turned = act(building(), wheelAction(-100, false)!).session;
    expect(turned.mode).toMatchObject({ turns: 1 });
    expect(act(turned, wheelAction(100, false)!).session.mode).toMatchObject({ turns: 0 });
  });

  it('samples the part under the pointer', () => {
    const sampled = click(newSession(), { part: { id: 'a', typePath: 'smelter' } }, 1).session;
    expect(sampled.mode).toMatchObject({ kind: 'build', typePath: 'smelter' });
  });

  it('nudges along the axis nearest to where the camera faces', () => {
    const nudged = (code: string, heading: number, ctrlKey = false, facing = 0) => {
      const { mode } = press(press(building(), 'KeyH'), code, { heading, facing }, { ctrlKey });
      return mode.kind === 'build' && mode.lock;
    };
    expect(nudged('ArrowUp', 10)).toMatchObject({ x: 100, z: 0 });
    expect(nudged('ArrowUp', 95)).toMatchObject({ y: 100 });
    expect(nudged('ArrowRight', 0, true)).toMatchObject({ y: 50 });
    expect(nudged('ArrowRight', 180)).toMatchObject({ y: -100 });
    expect(nudged('PageUp', 0)).toMatchObject({ z: 100 });
    expect(nudged('ArrowUp', 10, false, 90)).toMatchObject({ x: 100, y: 0 });
    // A turned part goes along its own sides.
    const askew = nudged('ArrowUp', 10, false, 210) as { x: number; y: number };
    expect([askew.x, askew.y].map(Math.round)).toEqual([87, 50]);
  });

  it('adds nudges up, and drops them when unlocked or placed', () => {
    const twice = press(press(press(building(), 'KeyH'), 'ArrowUp'), 'ArrowUp');
    expect(twice.mode).toMatchObject({ lock: { x: 200 } });
    expect(press(twice, 'KeyH').mode).not.toHaveProperty('lock');
    expect(click(twice).session.mode).not.toHaveProperty('lock');
  });

  it('nudges only what is locked', () => {
    expect(press(building(), 'ArrowUp')).toEqual(building());
  });

  it('steps through the build modes both ways, and remembers them for each part', () => {
    const step = (session: Session, steps?: 1 | -1) => act(session, { type: 'nextBuildMode', steps }, { buildModes: 3 }).session;
    const vertical = step(building(), -1);
    expect(vertical.mode).toMatchObject({ buildMode: 2 });
    expect(step(vertical).mode).toMatchObject({ buildMode: 0 });
    const other = choose(vertical, { kind: 'part', typePath: 'smelter' });
    expect(other.mode).toMatchObject({ buildMode: 0 });
    expect(choose(other, wall).mode).toMatchObject({ buildMode: 2 });
  });
});

describe('dismantling', () => {
  const start = () => press(newSession(), 'KeyF');
  const part = (id: string, typePath = 'wall') => ({ part: { id, typePath } });
  /** Ctrl goes down on the first part, and comes up again after the last. */
  const sweep = (session: Session, ...parts: { part: { id: string; typePath: string } }[]): Session =>
    [...parts, undefined].reduce((now, aim) => {
      if (now.mode.kind !== 'dismantle') throw new Error('not dismantling');
      return { ...now, mode: sweepOver(now.mode, aim !== undefined, aim?.part) };
    }, session);

  it('takes the part under the pointer, or everything marked', () => {
    expect(click(start(), { part: { id: 'a', typePath: 'wall' } }).effect).toEqual({ type: 'dismantle', ids: ['a'] });
    // Coming back to a part leaves it marked, and pressing Ctrl on a marked one takes marks away.
    let session = sweep(start(), part('a'), part('b'), part('a'), part('c'));
    session = sweep(session, part('a'), part('c'), part('d'));
    expect(click(session).effect).toEqual({ type: 'dismantle', ids: ['b'] });
    expect(click(start()).effect).toBeUndefined();
  });

  it('takes marks back when Ctrl was held for undo', () => {
    const [sweep, [before, after]] = [new Sweep(), [{}, {}]];
    let { mode } = start();
    const over = (isHeld: boolean, blueprint: unknown, id: string) => {
      if (mode.kind === 'dismantle') mode = sweep.over(mode, isHeld, blueprint, part(id).part);
      return mode.kind === 'dismantle' ? [...mode.marked] : undefined;
    };
    expect(over(true, before, 'a')).toEqual(['a']);
    expect(over(true, after, 'a')).toEqual([]);
    expect(over(true, after, 'b')).toEqual([]);
    over(false, after, 'b');
    expect(over(true, after, 'b')).toEqual(['b']);
  });

  it('leaves other kinds alone while the filter is on', () => {
    const session = press(start(), 'KeyG', part('a'));
    expect(click(session, { part: { id: 'x', typePath: 'smelter' } }).effect).toBeUndefined();
    expect(click(session, { part: { id: 'a', typePath: 'wall' } }).effect).toEqual({ type: 'dismantle', ids: ['a'] });
  });

  it('marks at most 50, and only the filtered type', () => {
    const session = sweep(press(start(), 'KeyG', part('a')), part('x', 'smelter'), ...Array.from({ length: 60 }, (_, i) => part(`w${i}`)));
    expect(session.mode.kind === 'dismantle' && session.mode.marked.size).toBe(MAX_MARKED);
    expect(session.mode.kind === 'dismantle' && session.mode.marked.has('x')).toBe(false);
  });

  it('has a second mode for whole blueprints, and starts in the last one', () => {
    const marked = sweep(press(start(), 'KeyG', part('a')), part('a'));
    // Not where the blueprints that were placed aren't known.
    expect(press(marked, 'KeyR')).toBe(marked);
    const whole = press(marked, 'KeyR', { buildModes: 2 });
    expect(whole.mode).toEqual({ kind: 'dismantle', marked: new Set(), whole: true });
    expect(press(press(whole, 'KeyF'), 'KeyF').mode).toEqual(whole.mode);
    const only = press(whole, 'KeyG', part('placed 1', 'Tower'));
    expect(click(only, part('placed 2', 'Floor')).effect).toBeUndefined();
    expect(click(only, part('placed 2', 'Tower')).effect).toEqual({ type: 'dismantle', ids: ['placed 2'] });
    expect(press(only, 'KeyX').mode).toEqual({ kind: 'menu', tab: 'customize' });
    expect(press(press(press(whole, 'KeyR', { buildModes: 2 }), 'KeyF'), 'KeyF').mode).toEqual({ kind: 'dismantle', marked: new Set() });
  });
});

describe('customizing and the hotbar', () => {
  it('keeps the filter that was set while dismantling', () => {
    const menu = press(press(press(newSession(), 'KeyF'), 'KeyG', { part: { id: 'a', typePath: 'wall' } }), 'KeyX');
    expect(menu.mode).toEqual({ kind: 'menu', tab: 'customize', onlyType: 'wall' });
    expect(choose(menu, { kind: 'swatch', id: 's1' }).mode).toEqual({ kind: 'customize', swatch: 's1', onlyType: 'wall' });
    expect(choose(menu, { kind: 'part', typePath: 'wall' }).mode).not.toHaveProperty('onlyType');
  });

  it('paints what the pointer is on', () => {
    const session = choose(newSession(), { kind: 'swatch', id: 's1' });
    expect(click(session, { part: { id: 'a', typePath: 'wall' } }).effect).toEqual({
      type: 'paint',
      id: 'a',
      swatch: 's1',
    });
  });

  it('paints only the filtered type', () => {
    const smelter = { part: { id: 'x', typePath: 'smelter' } };
    const session = press(choose(newSession(), { kind: 'swatch', id: 's1' }), 'KeyG', { part: { id: 'a', typePath: 'wall' } });
    expect(session.mode).toMatchObject({ swatch: 's1', onlyType: 'wall' });
    expect(click(session, smelter).effect).toBeUndefined();
    expect(click(session, { part: { id: 'b', typePath: 'wall' } }).effect).toMatchObject({ type: 'paint', id: 'b' });
    expect(click(press(session, 'KeyG'), smelter).effect).toMatchObject({ type: 'paint', id: 'x' });
  });

  it('holds a part once in each row', () => {
    const keep = (session: Session, code: string) => press(session, code, undefined, { altKey: true });
    const first = keep(building(), 'Digit1');
    const moved = keep(first, 'Digit3');
    expect(moved.hotbars[0]!.map((item) => item !== undefined).indexOf(true)).toBe(2);
    const nextRow = keep(act(moved, wheelAction(-1, true)!).session, 'Digit1');
    expect([nextRow.hotbars[0]![2], nextRow.hotbars[1]![0]]).toEqual([wall, wall]);
  });

  it('keeps ten rows of ten slots, with 0 as the last', () => {
    const saved = press(building(), 'Digit0', undefined, { altKey: true });
    expect(saved.hotbars[0]![9]).toEqual(wall);
    const looking = press(saved, 'KeyF');
    expect(press(looking, 'Digit0').mode).toMatchObject({ kind: 'build', typePath: 'wall' });
    const other = act(looking, wheelAction(1, true)!).session;
    expect(other.hotbar).toBe(9);
    expect(press(other, 'Digit0').mode.kind).toBe('dismantle');
  });
});

describe('quick switch', () => {
  const part = (name: string) => ({ kind: 'part', typePath: catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath }) as const;
  const nameIn = ({ mode }: Session) => (mode.kind === 'build' ? /Build_(\w+)_C$/.exec(mode.typePath)![1] : undefined);

  it('goes round the parts of a group, both ways', () => {
    const start = choose(newSession(), part('Foundation_Concrete_8x1'));
    const second = press(start, 'KeyE');
    const third = press(second, 'KeyE');
    expect([second, third, press(third, 'KeyE')].map(nameIn)).toEqual(
      ['Foundation_Concrete_8x2', 'Foundation_Concrete_8x4', 'Foundation_Concrete_8x1']);
    expect(nameIn(act(start, { type: 'quickSwitch', steps: -1 }).session)).toBe('Foundation_Concrete_8x4');
    const without2 = { isAvailable: (typePath: string) => !typePath.includes('8x2') };
    expect(nameIn(press(start, 'KeyE', without2))).toBe('Foundation_Concrete_8x4');
  });

  it('takes a new part unlocked, and does nothing with empty hands', () => {
    const locked = press(choose(newSession(), part('ConveyorBeltMk1')), 'KeyH');
    expect(press(locked, 'KeyE').mode).toEqual(choose(newSession(), part('ConveyorBeltMk2')).mode);
    expect(press(newSession(), 'KeyE')).toEqual(newSession());
  });

  it('steps through swatches of one kind', () => {
    const after = (id: string) => press(choose(newSession(), { kind: 'swatch', id }), 'KeyE').mode;
    expect(after(swatchPath('Slot15'))).toMatchObject({ swatch: swatchPath('Slot18') });
    expect(after(swatchPath('Slot17'))).toMatchObject({ swatch: swatchPath('Slot0') });
    expect(after(materialId('FICSIT Foundation'))).toMatchObject({ swatch: materialId('Concrete Foundation') });
    expect(after(materialId('Steel Wall'))).toMatchObject({ swatch: materialId('FICSIT Wall') });
  });
});

describe('flight', () => {
  const still: Flight = { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 };
  const ahead = { forward: 1, right: 0, up: 0, sprint: false };

  it('reaches the speed of flight mode, whichever way it moves', () => {
    const speed = (input: typeof ahead) => {
      const { velocity } = fly(still, input, 5);
      return Math.hypot(velocity.x, velocity.y);
    };
    expect(speed(ahead)).toBeCloseTo(1400);
    expect(speed({ ...ahead, right: 1 })).toBeCloseTo(1400);
    expect(speed({ ...ahead, sprint: true })).toBeCloseTo(2777);
    expect(fly(still, { ...ahead, up: 1, sprint: true }, 5).velocity.z).toBeCloseTo(2400);
  });

  it('gives the same path at any frame rate', () => {
    let steps = still;
    for (let i = 0; i < 60; i++) steps = fly(steps, ahead, 1 / 60);
    expect(steps.position.x).toBeCloseTo(fly(still, ahead, 1).position.x, 6);
  });

  it('stops short of looking straight up and wraps around', () => {
    expect(look(still, -90, 500)).toMatchObject({ yaw: 270, pitch: 89 });
  });
});

it('colours the hologram by the worst issue', () => {
  const issue = (severity: 'error' | 'warning') => ({ partId: 'a', severity, message: '' });
  expect(hologramState([])).toBe('valid');
  expect(hologramState([issue('warning')])).toBe('warning');
  expect(hologramState([issue('warning'), issue('error')])).toBe('blocked');
});

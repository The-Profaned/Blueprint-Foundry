import { circuitFrom, optionsOf, powerOfEach } from '../../src/augment';
import { partLength } from '../../src/blueprint/costs';
import { getParts } from '../../src/blueprint/io';
import { PLATFORM_TRACK } from '../../src/blueprint/parts';
import type { Blueprint, SaveEntity } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import { onwardLinks, trackEnds } from '../../src/editor/connectors';
import { isSignal } from '../../src/editor/signals';
import { isPipe } from '../../src/rules/families';
import { factsAbout, write } from './facts';

// What the game shows with E on parts that only have numbers to show. Nothing flows or runs in a blueprint, so
// these are the numbers of a part at rest, and what follows from how it is built and connected.

export interface Reading {
  name: string;
  value: string;
  /** How full its bar is, from 0 to 1. Without it there is no bar. */
  share?: number;
}

export interface Readings {
  groups: { title: string; rows: Reading[] }[];
  /** Why it doesn't work, for example. */
  note?: string;
}

const perMinute = (amount: number) => `${write(amount)} m³ a minute`;
const megawatts = (amount: number) => `${write(amount)} MW`;
const of = (name: string, most: number, unit: string, now = 0): Reading => ({ name, value: `${write(now)} of ${write(most)} ${unit}`, share: most && now / most });
/** The inside of every pipe, in metres (`mRadius`). */
const PIPE_RADIUS = 0.65;
/** What the pump itself lets through, in m³ a minute (`mDefaultFlowLimit`). */
const PUMP_FLOW = 600;

const connectorsOf = (part: SaveEntity, name: RegExp): string[] => part.components.flatMap(({ pathName }) => (name.test(pathName) ? pathName : []));

/** The power grid at these connectors, with every building on it running, also machines without a recipe and generators without fuel. */
function gridAt(blueprint: Blueprint, title: string, own: SaveEntity, from: string[]) {
  const reached = circuitFrom(blueprint, from, true);
  const parts = getParts(blueprint).filter(({ components }) => components.some(({ pathName }) => reached.has(pathName)));
  // A switch that is on joins its own two sides.
  const isAlone = parts.every(({ instanceName }) => instanceName === own.instanceName);
  let [use, made, boost] = [0, 0, 0];
  for (const [i, power] of powerOfEach(blueprint, parts).entries()) {
    const facts = factsAbout(parts[i]!.typePath);
    use += power.use ?? power.max ?? 0;
    made += power.production ?? facts.makes ?? 0;
    boost += facts.boost ?? 0;
  }
  const rows: Reading[] = [
    { name: 'Used now', value: megawatts(0) },
    { name: 'Used with everything running', value: megawatts(use) },
    { name: 'Made now', value: megawatts(0) },
    { name: 'Made with every generator running', value: megawatts(made * (1 + boost)) },
  ];
  return { isAlone, group: { title, rows: isAlone ? [{ name: 'Connected', value: 'No' }] : rows } };
}

/** Why a signal can't work, or what it shows without a train near it. */
function stateOf(blueprint: Blueprint, signal: SaveEntity): { state: string; isWorking: boolean } {
  const namesIn = (part: SaveEntity, list: string): string[] => ((part.properties as Record<string, any>)[list]?.values ?? []).map(({ pathName }: { pathName: string }) => pathName).filter(Boolean);
  const signals = getParts(blueprint).filter(isSignal).map((part) => ({ part, before: namesIn(part, 'mGuardedConnections'), behind: namesIn(part, 'mObservedConnections') }));
  const own = signals.find(({ part }) => part.instanceName === signal.instanceName)!;
  const broken = (state: string) => ({ state, isWorking: false });
  if (!own.before.length || !own.behind.length) return broken('There is no railway on one of its sides.');

  // The block behind it reaches to the next signals, whichever way those face.
  const trackOf = new Map(trackEnds(blueprint).map(({ id, partId }) => [id, partId]));
  const onward = onwardLinks(blueprint);
  const isParted = (a: string, b: string) => signals.some(({ before, behind }) => (before.includes(a) && behind.includes(b)) || (before.includes(b) && behind.includes(a)));
  const block = new Set(own.behind);
  for (const end of block) {
    const track = trackOf.get(end);
    if (track) for (const other of [0, 1]) block.add(`${track}.TrackConnection${other}`);
    for (const next of onward(end)) if (!isParted(end, next)) block.add(next);
  }
  const isIn = (names: string[]) => names.some((name) => block.has(name));
  const isPath = ({ typePath }: SaveEntity) => typePath.includes('PathSignal');
  if (isIn(own.before)) return broken('The railway leads around it, so it parts no blocks.');
  if (signals.some(({ part, behind }) => isIn(behind) && isPath(part) !== isPath(signal))) return broken('Both block and path signals lead into the block behind it.');
  if (!signals.some(({ before }) => isIn(before))) return broken('No signal leads out of the block behind it.');
  if (isPath(signal)) {
    const types = new Map(getParts(blueprint).map(({ instanceName, typePath }) => [instanceName, typePath]));
    if ([...block].some((end) => types.get(trackOf.get(end) ?? '') === PLATFORM_TRACK)) return broken('There is a station in the block behind it, which only a block signal can lead to.');
    return { state: 'Stop, until a train asks for a way through', isWorking: true };
  }
  return { state: 'Go, the block behind it is free', isWorking: true };
}

/** Undefined for parts that the game shows nothing about, or that have a screen for their settings and no numbers besides. */
export function readingsOf(blueprint: Blueprint, part: SaveEntity): Readings | undefined {
  const { typePath, instanceName } = part;
  const def = catalog.get(typePath);
  const facts = factsAbout(typePath);
  const fluid: Reading = { name: 'Fluid', value: 'None' };
  if (isPipe(typePath)) {
    const holds = (Math.PI * PIPE_RADIUS ** 2 * (partLength(part) ?? 0)) / 100;
    return { groups: [{ title: 'In this pipe', rows: [fluid, of('Amount', holds, 'm³'), of('Flow', (def?.flowLimit ?? 0) * 60, 'm³ a minute')] }] };
  }
  switch (def?.nativeClass) {
    case 'FGBuildablePipeReservoir':
      return { groups: [
        { title: 'Stored', rows: [fluid, of('Amount', facts.capacity ?? 0, 'm³')] },
        { title: 'Flow', rows: [{ name: 'In', value: perMinute(0) }, { name: 'Out', value: perMinute(0) }, { name: 'Difference', value: perMinute(0) }] },
      ] };
    case 'FGBuildablePipelinePump': {
      const flow = of('Flow', optionsOf(part)?.flow ?? PUMP_FLOW, 'm³ a minute');
      if (!facts.headLift) return { groups: [{ title: 'Now', rows: [fluid, flow] }] };
      return { groups: [{ title: 'Now', rows: [fluid, flow, of('Head lift', facts.headLift, 'm'), { name: 'Head lift at most', value: `${write(facts.mostHeadLift ?? facts.headLift)} m` }] }], note: 'It has no power. Until then it lifts nothing, and only keeps the fluid from flowing back.' };
    }
    case 'FGBuildablePowerStorage':
      return { groups: [
        { title: 'Stored', rows: [of('Charge', facts.stores ?? 0, 'MWh'), of('Charging with', facts.charge ?? 0, 'MW')] },
        gridAt(blueprint, 'Power grid', part, connectorsOf(part, /\.PowerConnection$/i)).group,
      ] };
    case 'FGBuildablePowerBooster': {
      const { isAlone, group } = gridAt(blueprint, 'Power grid', part, connectorsOf(part, /\.PowerConnection$/i));
      return { groups: [{ title: 'What it adds', rows: [{ name: 'By itself', value: megawatts(facts.makes ?? 0) }, { name: 'To the whole grid', value: `${write((facts.boost ?? 0) * 100)}%` }] }, group],
        ...(!isAlone && { note: 'It has no Alien Power Matrix, with which it adds more.' }) };
    }
    case 'FGBuildablePowerPole': {
      const wires = getParts(blueprint).flatMap(({ specialProperties: wire }) => (wire.type === 'PowerLineSpecialProperties' ? [wire.source.pathName, wire.target.pathName] : []));
      const points = (def.connections ?? []).filter(({ kind, hidden }) => kind === 'power' && !hidden);
      const names = points.map(({ name }) => (name === 'PowerTowerConnection' ? 'At the top' : points.some(({ powerTower }) => powerTower) ? 'At the foot' : points.length > 1 ? `On side ${name.slice(-1)}` : 'In use'));
      const ends = points.map(({ name }) => `${instanceName}.${name}`);
      return { groups: [
        { title: 'Power lines', rows: points.map(({ maxWires = 0 }, i) => of(names[i]!, maxWires, 'lines', wires.filter((end) => end.toLowerCase() === ends[i]!.toLowerCase()).length)) },
        gridAt(blueprint, 'Power grid', part, connectorsOf(part, /\.Power(Tower)?Connection\d?$/i)).group,
      ] };
    }
    case 'FGBuildableCircuitSwitch':
    case 'FGBuildablePriorityPowerSwitch':
      // A is on the left, seen from the side with the handle.
      return { groups: ['A', 'B'].map((side, i) => gridAt(blueprint, `Power grid ${side}`, part, connectorsOf(part, new RegExp(`\\.PowerConnection${i + 1}$`, 'i'))).group) };
    case 'FGBuildableConveyorMonitor':
      return { groups: [{ title: 'Over the last minute', rows: [{ name: 'Passed', value: '0 items a minute' }] }] };
    case 'FGBuildableRailroadSignal': {
      const { state, isWorking } = stateOf(blueprint, part);
      return isWorking ? { groups: [{ title: 'Without a train', rows: [{ name: 'It shows', value: state }] }] } : { groups: [{ title: 'Without a train', rows: [{ name: 'It shows', value: 'Stop, because it can\'t work' }] }], note: state };
    }
  }
  return undefined;
}

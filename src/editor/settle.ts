import type { Blueprint } from '../blueprint/types';
import { settleElevatorPower, settleStops, stopProblem } from './elevators';
import { settleMonitors } from './onLine';
import { settleBufferStops, settlePlatforms } from './platforms';
import { settleSignals } from './signals';
import { settleTowerWires } from './towers';
import { settleJoints, settleSwitches } from './tracks';

/** Every edit goes through this. Some parts save which others they belong to, which has to follow where those stand now. */
export const settle = (from: Blueprint, to: Blueprint): Blueprint =>
  [settleMonitors, settleStops, settleTowerWires, settlePlatforms, settleBufferStops, settleJoints, settleSignals, settleSwitches, settleElevatorPower].reduce((result, follow) => follow(from, result), to);

/**
 * Version 1.2.6 of the game saves what a blueprint costs, by a formula for belts, pipes and wires that isn't known yet.
 * So its list stays only while the parts do, also after undo. The game loads an empty one, which 1.2.5 saved itself.
 */
function withoutOldCosts(from: Blueprint, to: Blueprint): Blueprint {
  const isSame = to.objects.length === from.objects.length && to.objects.every((object, i) => object === from.objects[i]);
  return isSame || to.header.itemCosts.length === 0 ? to : { ...to, header: { ...to.header, itemCosts: [] } };
}

/** Settles an edit, or throws an error that tells the player why the game doesn't allow it. */
export function allowed(from: Blueprint, edited: Blueprint): Blueprint {
  const to = settle(from, edited);
  const problem = stopProblem(from, to);
  if (problem) throw new Error(problem);
  return withoutOldCosts(from, to);
}

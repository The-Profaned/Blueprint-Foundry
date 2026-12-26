import type { ConnectionPoint } from './types';

/** How many power lines fit on a connection. Assumes that daisy chaining is unlocked, because a blueprint can be made for later. */
export const mostWires = ({ maxWires, daisyChain }: Pick<ConnectionPoint, 'maxWires' | 'daisyChain'>): number | undefined =>
  daisyChain ? Math.max(2, maxWires ?? 2) : maxWires;

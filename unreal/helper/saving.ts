import { withUpdatedHeader } from '../../src/blueprint/costs';
import { blueprintIO, inGameOrder } from '../../src/blueprint/io';
import type { Blueprint } from '../../src/blueprint/types';

/** The files as the game writes them. */
export const forGame = (blueprint: Blueprint) => blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint)));

/** Windows' reasons, for the player. */
export function whyNotSaved(error: NodeJS.ErrnoException): string {
  switch (error.code) {
    case 'ENOENT':
      return "It wasn't saved, because that folder isn't there.";
    case 'EPERM':
    case 'EACCES':
    case 'EBUSY':
      return "It wasn't saved. The file is read-only, or another program is using it. Try again.";
    case 'ENOSPC':
      return "It wasn't saved, because the disk is full.";
    default:
      return error.message;
  }
}

import type { Need } from '../../src/rules';

// Why a hologram is red, in the game's own words: Messages_UI/ConstructDisqualifiers in its text files.

const NEEDS: Record<Need, string> = {
  wall: 'Must snap to a Wall or similar!',
  ceiling: 'Must be built on a ceiling!',
  building: 'Must snap to a Foundation or similar!',
  track: 'Must snap to a Railroad Track!',
  platform: 'This must be placed inline with another train platform!',
  elevator: 'Must snap to a Personnel Elevator!',
  level: 'Surface is too uneven!',
};

/** What our rules say, and what the game says to the same. The rest has no words in the game, or says more than them. */
const WORDS: [RegExp, string][] = [
  [/^This overlaps /, "Encroaching another object's clearance!"],
  [/^This clips into /, "Overlapping another object's clearance, clipping may occur"],
  [/^(An identical part is already here|There is already one in that spot)/, 'An identical buildable is already built there!'],
  [/^This building can't be placed in a Blueprint/, 'Hologram cannot be placed in Blueprint Designer!'],
  [/^This belt is .* long\./, 'Conveyor Belt is too long!'],
  [/^This belt is too short/, 'Conveyor Belt is too short!'],
  [/^This belt climbs/, 'Conveyor Belt is too steep!'],
  [/^There is no room for the bends of this belt/, 'Invalid Conveyor Belt shape!'],
  [/^There is no room for the bends of this (pipe|hypertube)/, 'Invalid Pipe shape!'],
  [/^This (pipe|hypertube) is .* long\./, 'Pipe is too long!'],
  [/^This (pipe|hypertube) bends too tightly/, 'Invalid Pipe shape!'],
  [/^This track is .* long\./, 'Railroad Track is too long!'],
  [/^This track climbs/, 'Railroad Track is too steep!'],
  [/^This power line is not connected/, 'Must be hooked up to a connection!'],
  [/^An elevator has 25 stops/, 'Maximum amount of Floor Stops reached!'],
  [/^These two are already connected/, 'Already connected with another wire!'],
  [/^Too many power lines/, 'No empty Power Line connections!'],
  [/^This power line is .* long\./, 'Wire is too long!'],
];

export const needWords = (need: Need): string => NEEDS[need];

export const gameWords = (message: string): string => WORDS.find(([ours]) => ours.test(message))?.[1] ?? message;

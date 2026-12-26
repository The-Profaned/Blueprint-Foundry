/** The game's numbers. docs/building-rules.md gives the source and certainty of each. Lengths in cm. */

export const TILE = 800;
/** Inside size of each Blueprint Designer, in tiles, as in a blueprint's designerDimension. */
export const DESIGNER_TILES = { mk1: 4, mk2: 5, mk3: 6 } as const;
/** Thickness of the designer's boundary. A blueprint saved by the game has parts 9.8 cm past it. */
export const DESIGNER_TOLERANCE = 10;

export const GRID = 100;
export const FINE_GRID = 50;

/** Overlaps smaller than this count as touching. Saved positions drift by about 0.02 cm. */
export const TOUCH_TOLERANCE = 1;

export const BELT_MAX_LENGTH = 5600.1;
export const BELT_MIN_LENGTH = 50;
export const BELT_MAX_INCLINE = 35;
export const BELT_BEND_RADIUS = 199;

export const LIFT_MAX_HEIGHT = 4800;
/** The lowest lift seen in a blueprint saved by the game. */
export const LIFT_LOWEST_SEEN = 200;
/** From the middle of a 1 m floor to 1 m above it. */
export const LIFT_LOWEST_FROM_HOLE = 150;

export const PIPE_MAX_LENGTH = 5600.1;
export const PIPE_MIN_LENGTH = 100;
export const PIPE_MIN_BEND_RADIUS = 75;

export const WIRE_MAX_LENGTH = 10000;
export const TOWER_WIRE_MAX_LENGTH = 30000;

/** Hypertubes and railways, for drawing new ones. */
export const HYPERTUBE_MAX_LENGTH = 10000;
export const HYPERTUBE_BEND_RADIUS = 300;
export const RAIL_MAX_LENGTH = 10000;
/** Also of each piece of a track that is cut (satisfactory.wiki.gg/wiki/Railway, `mMinLength`). */
export const RAIL_MIN_LENGTH = 1200;
export const RAIL_MIN_BEND_RADIUS = 1500;
/** The radius the game bends new pipes to. PIPE_MIN_BEND_RADIUS is what it still accepts. */
export const PIPE_BEND_RADIUS = 100;
export const RAIL_MAX_INCLINE = 25;
/** Ladders grow 2 m at a time, up to ten times. */
export const LADDER_SEGMENT = 200;
/** Elevators: FLOOR_HEIGHT, MIN_HEIGHT_BETWEEN_FLOORS, SHAFT_HALF_WIDTH and MAX_NUM_FLOORS in the game's headers, and mMaxElevatorHeight in its files. */
export const ELEVATOR_FLOOR = 400;
export const ELEVATOR_STOPS_APART = ELEVATOR_FLOOR + 100;
export const ELEVATOR_HALF_WIDTH = 400;
export const ELEVATOR_MAX_STOPS = 25;
export const ELEVATOR_MAX_HEIGHT = 20_000;
export const BEAM_MAX_LENGTH = 4000;
export const BEAM_SIZE = 100;
/** Extra copies in one zoop, so ten parts in all. */
export const ZOOP_MAX_EXTRA = 9;

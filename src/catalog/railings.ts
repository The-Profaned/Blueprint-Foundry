// The game has sloped versions of two railings (`mAngledVariants`). They aren't in the build menu and have no recipe of
// their own: the game builds one when the level railing is pointed at the side of a ramp or stairs.

const FOLDER = '/Game/FactoryGame/Buildable/Building/Fence/';
const pathOf = (name: string): string => `${FOLDER}${name}.${name}_C`;

/** Named by how far they climb over their 8 m, in metres. Left ones climb towards +Y with their front at +X, right ones with it at -X. */
const RAILINGS = [
  { level: pathOf('Build_Fence_01'), left: (rise: number) => pathOf(`Build_FenceRamp_8x${rise}_L`), right: (rise: number) => pathOf(`Build_FenceRamp_8x${rise}_R`) },
  { level: pathOf('Build_Railing_01'), left: (rise: number) => pathOf(`Build_SM_RailingRamp_8x${rise}_01`), right: (rise: number) => pathOf(`Build_SM_RailingRamp_8x${rise}_01`) },
];
const RISES = [1, 2, 4];

const levels = new Map(RAILINGS.flatMap(({ level, left, right }) => RISES.flatMap((rise) => [left(rise), right(rise)].map((path) => [path, level] as const))));

/** The railing in the build menu that a sloped one is built with. Other parts stay what they are. */
export const levelRailing = (typePath: string): string => levels.get(typePath) ?? typePath;

export const isSlopedRailing = (typePath: string): boolean => levels.has(typePath);

/** Every sloped version of a railing. */
export const slopedRailings = (typePath: string): string[] => [...levels].filter(([, level]) => level === typePath).map(([path]) => path);

/** The version that climbs this many cm. */
export function slopedRailing(typePath: string, rise: number, side: 'left' | 'right'): string | undefined {
  const railing = RAILINGS.find(({ level }) => level === typePath);
  return railing && RISES.includes(rise / 100) ? railing[side](rise / 100) : undefined;
}

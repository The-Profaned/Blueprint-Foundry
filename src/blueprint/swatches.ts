const FOLDER = '/Game/FactoryGame/Buildable/-Shared/Customization';
const classPath = (folder: string, name: string) => `${FOLDER}/${folder}/${name}.${name}_C`;

export const swatchPath = (name: string): string => classPath('Swatches', `SwatchDesc_${name}`);

interface Swatch {
  /** Class path. */
  id: string;
  name: string;
  /** The number a painted part saves as its color slot. */
  slot?: number;
}

/** The classes Slot18 to Slot20 are numbered and named differently from their class. */
const LATE = 18;
const nameOfSlot: Record<number, string> = { 0: 'Factory', 16: 'Foundation', 17: 'Pipeline' };

/**
 * The swatches and metal finishes the game offers, from its own class data (ID and the text key of
 * mDisplayName). Left out are the ones it uses by itself, and Custom, whose colors are on the part.
 */
export const SWATCHES: readonly Swatch[] = [
  ...Array.from({ length: 21 }, (_, i) => ({
    id: swatchPath(`Slot${i}`),
    name: nameOfSlot[i] ?? `Swatch ${i < LATE ? i : i - 2}`,
    slot: i < LATE ? i : i + 6,
  })),
  { id: swatchPath('Concrete'), name: 'Concrete', slot: 18 },
  ...['Unpainted', 'CarbonSteel', 'Caterium', 'Chrome', 'Copper'].map((name) => ({
    id: classPath('PaintFinishes/Metals', `PaintFinishDesc_${name}`),
    name: `${name.replace(/([a-z])([A-Z])/g, '$1 $2')} finish`,
  })),
];

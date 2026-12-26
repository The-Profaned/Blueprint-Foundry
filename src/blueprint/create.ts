import { designerByMark, type DesignerMark } from './designers';
import gameFormat from './gameFormat.json';
import { DEFAULT_COLOR, DEFAULT_ICON_ID } from './settings';
import type { Blueprint } from './types';

// TypeScript reads the fixed-length lists in the JSON as lists of any length.
const format = gameFormat as unknown as Pick<Blueprint, 'compressionInfo' | 'header'>;

/**
 * An empty blueprint, in the file format of game version 1.2.
 * gameFormat.json holds the version numbers from a blueprint that the game saved.
 */
export function createBlueprint(name: string, mark: DesignerMark): Blueprint {
  const { foundations } = designerByMark(mark);
  const { compressionInfo, header } = structuredClone(format);
  return {
    name,
    compressionInfo,
    header: {
      ...header,
      designerDimension: { x: foundations, y: foundations, z: foundations },
      itemCosts: [],
      recipeReferences: [],
    },
    config: {
      configVersion: 6,
      description: '',
      color: { ...DEFAULT_COLOR },
      iconID: DEFAULT_ICON_ID,
      referencedIconLibrary: '/Game/FactoryGame/-Shared/Blueprint/IconLibrary',
      iconLibraryType: 'IconLibrary',
      // The first player of the save, which is what the game writes in a single-player game.
      lastEditedBy: { serviceProvider: 6, playerInfoTableIndex: 0 },
    },
    objects: [],
  };
}

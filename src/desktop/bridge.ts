import type { BlueprintFiles } from '../blueprint/types';

/** One blueprint in the game's own folder. */
export interface BlueprintEntry {
  name: string;
  /** Last change, in milliseconds since 1970. */
  modified: number;
}

/** The game keeps one blueprint folder for each world (session name). */
export interface World {
  name: string;
  blueprints: BlueprintEntry[];
}

export interface DesktopInfo {
  version: string;
  /** Where Satisfactory is installed, if it was found. */
  gameFolder?: string;
  /** The folder with models and icons the person chose, if any. */
  artFolder?: string;
}

/** 'never', 'always', or only if the file on disk still has this `modified` time. */
export type Replace = 'never' | 'always' | { modified: number };

/** What the desktop app offers the page. In a browser there is no bridge. */
export interface DesktopBridge {
  info(): Promise<DesktopInfo>;

  /** The blueprints in the game's folder, newest first. Empty if the game has none. */
  listWorlds(): Promise<World[]>;
  openBlueprint(world: string, name: string): Promise<BlueprintFiles>;
  /**
   * Writes both files into the world's folder. If the name is taken and `replace` doesn't allow
   * replacing it, it changes nothing and answers 'exists'. Replaced files are backed up first.
   * 'tooLong' means the whole path is longer than Windows programs can usually open.
   */
  saveBlueprint(world: string, files: BlueprintFiles, replace: Replace): Promise<BlueprintEntry | 'exists' | 'tooLong'>;

  /** Asks for the folder with models and icons and remembers it. Undefined if cancelled. */
  chooseArtFolder(): Promise<string | undefined>;
  /** One file from that folder, by its path with forward slashes. Undefined if it isn't there. */
  readArt(path: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
}

declare global {
  interface Window {
    desktop?: DesktopBridge;
  }
}

export const desktop = typeof window === 'undefined' ? undefined : window.desktop;

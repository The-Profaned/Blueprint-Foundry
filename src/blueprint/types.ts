import type { Blueprint } from '@etothepii/satisfactory-file-parser';

export type { Blueprint, SaveComponent, SaveEntity } from '@etothepii/satisfactory-file-parser';

/** Game coordinates: centimetres, Z up, left-handed (Unreal). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Rotation quaternion, in the game's coordinates. */
export interface Quat extends Vec3 {
  w: number;
}

export interface Transform {
  translation: Vec3;
  rotation: Quat;
  scale3d: Vec3;
}

/** The two files the game keeps for one blueprint. */
export interface BlueprintFiles {
  /** File name without extension, which is the name shown in the game. */
  name: string;
  sbp: Uint8Array;
  sbpcfg: Uint8Array;
}

/** Reads and writes the game's blueprint files. Must work in a browser. */
export interface BlueprintIO {
  /** Throws if the files can't be read without losing data. */
  read(files: BlueprintFiles): Blueprint;
  write(blueprint: Blueprint): BlueprintFiles;
}

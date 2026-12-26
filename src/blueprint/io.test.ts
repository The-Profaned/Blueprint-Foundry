import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from './io';
import type { BlueprintFiles } from './types';

const fixtures = new URL('./fixtures/', import.meta.url);

const load = (name: string): BlueprintFiles => ({
  name,
  sbp: new Uint8Array(readFileSync(new URL(encodeURIComponent(`${name}.sbp`), fixtures))),
  sbpcfg: new Uint8Array(readFileSync(new URL(encodeURIComponent(`${name}.sbpcfg`), fixtures))),
});

const names = readdirSync(fixtures)
  .filter((file) => file.endsWith('.sbp'))
  .map((file) => file.slice(0, -'.sbp'.length));

describe('blueprint files', () => {
  it.each(names)('writes %s back byte for byte', (name) => {
    const original = load(name);
    const written = blueprintIO.write(blueprintIO.read(original));
    expect(Buffer.from(written.sbp).equals(original.sbp)).toBe(true);
    expect(Buffer.from(written.sbpcfg).equals(original.sbpcfg)).toBe(true);
  });

  it('keeps an edited position', () => {
    const blueprint = blueprintIO.read(load('2Belt Platform'));
    const parts = getParts(blueprint);
    expect(parts).toHaveLength(4);
    const { translation } = parts[0]!.transform;
    translation.x += 800;

    const reloaded = getParts(blueprintIO.read(blueprintIO.write(blueprint)));
    expect(reloaded).toHaveLength(4);
    expect(reloaded[0]!.transform.translation).toEqual(translation);
  });

  it('rejects a truncated file', () => {
    const files = load('2Belt Platform');
    expect(() => blueprintIO.read({ ...files, sbp: files.sbp.slice(0, 700) })).toThrow();
  });

  it.each(names)('rejects the .sbp of %s renamed to .sbpcfg', (name) => {
    const files = load(name);
    expect(() => blueprintIO.read({ ...files, sbpcfg: files.sbp })).toThrow();
  });
});

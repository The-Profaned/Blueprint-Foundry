import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BlueprintHeader, BlueprintReader } from '@etothepii/satisfactory-file-parser';
import { expect, it } from 'vitest';
import { blueprintIO } from './io';
import { checkLists } from './lengths';

const read = (end: string) => new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', `2-3 Balancer.${end}`)));
const [sbp, sbpcfg] = [read('sbp'), read('sbpcfg')];
/** With one damaged number, at every place where one can start. Such a number once took seconds and then all of the memory. */
function* damaged(bytes: Uint8Array): Generator<Uint8Array> {
  for (let at = 0; at + 4 <= bytes.length; at++)
    for (const number of [-2_000_000_000, 2_000_000_000, -bytes.length]) {
      const copy = new Uint8Array(bytes);
      new DataView(copy.buffer).setInt32(at, number, true);
      yield copy;
    }
}

it('is done at once with settings that are damaged anywhere', () => {
  for (const settings of damaged(sbpcfg)) {
    const from = performance.now();
    try {
      blueprintIO.read({ name: 'Damaged', sbp, sbpcfg: settings });
    } catch {
      // Saying what is wrong is as good as reading it.
    }
    expect(performance.now() - from).toBeLessThan(1000);
  }
});

it('is done at once with a blueprint whose start is damaged anywhere', () => {
  const reader = new BlueprintReader(new Uint8Array(sbp).buffer);
  BlueprintHeader.Parse(reader);
  const start = sbp.subarray(0, reader.getBufferPosition());
  expect(() => checkLists(new Uint8Array(start).buffer)).not.toThrow();
  let refused = 0;
  for (const { buffer } of damaged(start)) {
    const from = performance.now();
    try {
      checkLists(buffer as ArrayBuffer);
      BlueprintHeader.Parse(new BlueprintReader(buffer));
    } catch {
      refused++;
    }
    expect(performance.now() - from).toBeLessThan(1000);
  }
  expect(refused).toBeGreaterThan(0);
});

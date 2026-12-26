import { expect, it } from 'vitest';
import { catalog } from '../catalog';
import { partName } from './names';

it('gives every part in the build menu a name of its own', () => {
  const names = catalog.all().map(({ typePath }) => partName(typePath));
  expect(new Set(names).size).toBe(names.length);
  expect(names).toContain('Foundation (1 m), Asphalt');
  expect(names).toContain('Smelter');
});

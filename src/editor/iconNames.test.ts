import { expect, it } from 'vitest';
import { findIcons } from '../blueprint/icons';
import { iconName, iconNamed, iconNames } from './iconNames';

it('finds every icon again by the name it shows', () => {
  expect(iconNames()).toHaveLength(findIcons().length);
  for (const { id } of findIcons()) expect(iconNamed(iconName(id))?.id).toBe(id);
  expect(iconNamed('no such icon')).toBeUndefined();
});

import { readFileSync } from 'node:fs';
import { build, type Rolldown } from 'vite';
import { expect, it } from 'vitest';

it('has the newest showcase in docs/index.html, or needs `npm run build:showcase`', async () => {
  const { output } = await build({ configFile: `${import.meta.dirname}/vite.config.ts`, logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput;
  const [page] = output as unknown as Rolldown.OutputAsset[];
  expect(output).toHaveLength(1);
  // Not toBe, which would print both pages.
  expect(readFileSync('docs/index.html', 'utf8') === page!.source).toBe(true);
});

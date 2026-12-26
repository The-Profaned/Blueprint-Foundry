import { defineConfig } from 'vitest/config';

// Only for `npm run build:showcase-data`. The tests of the project don't come here.
export default defineConfig({
  root: `${import.meta.dirname}/../..`,
  test: { include: ['showcase/data/make.ts'], testTimeout: 600_000, disableConsoleIntercept: true },
});

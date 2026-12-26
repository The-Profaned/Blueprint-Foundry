import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths, so the built app can also be opened inside a desktop shell.
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts', 'desktop/*.test.ts', 'unreal/helper/*.test.ts', 'showcase/*.test.ts'],
    // The heavy ones take longer than the usual 5 s while something else keeps the PC busy.
    testTimeout: 30_000,
  },
});

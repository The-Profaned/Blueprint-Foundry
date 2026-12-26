import { defineConfig } from 'vite';

// Builds the helper as one file that Node runs without anything installed beside it.
export default defineConfig({
  root: import.meta.dirname,
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: 'main.ts',
    target: 'node22',
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: { output: { format: 'es', entryFileNames: 'helper.mjs' } },
  },
});

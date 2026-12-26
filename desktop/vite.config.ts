import { defineConfig } from 'vite';

// Builds the program's own two scripts. The page is the normal web build, put next to them in web/.
export default defineConfig({
  root: import.meta.dirname,
  publicDir: false,
  ssr: { noExternal: true, external: ['electron'] },
  build: {
    ssr: true,
    target: 'node24',
    outDir: 'app',
    emptyOutDir: true,
    rollupOptions: {
      input: { main: 'main.ts', preload: 'preload.ts' },
      // A sandboxed preload script has to be CommonJS.
      output: { format: 'cjs', entryFileNames: '[name].cjs' },
    },
  },
});

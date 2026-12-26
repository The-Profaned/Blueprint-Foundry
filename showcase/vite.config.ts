import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Its license asks to go wherever its code goes. */
const license = readFileSync(new URL('../node_modules/three/LICENSE', import.meta.url), 'utf8').trim();

/** Puts the script into the page itself, so that one file is all of it. A browser doesn't load scripts beside a page that is opened by a double click. */
const inOneFile: Plugin = {
  name: 'in-one-file',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['index.html'];
    const script = Object.values(bundle).find((file) => file.type === 'chunk');
    if (page?.type !== 'asset' || !script || Object.keys(bundle).length !== 2) throw new Error(`Not one page and one script: ${Object.keys(bundle)}`);
    const code = script.code.trim().replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
    const html = String(page.source).replace(/\n?\s*<script type="module"[^>]*src="[^"]*"[^>]*><\/script>/, '');
    page.source = html.replace('</body>', () => `<!-- The 3D pictures are drawn with three.js, which is in the script below.\n\n${license}\n-->\n<script type="module">\n${code}\n</script>\n</body>`);
    delete bundle[script.fileName];
  },
};

// `npm run build:showcase` makes docs/index.html, which GitHub Pages shows as the project's site.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  // The video and its picture lie beside the page that is built.
  publicDir: '../docs',
  json: { stringify: true },
  plugins: [inOneFile],
  build: {
    outDir: '../docs',
    emptyOutDir: false,
    copyPublicDir: false,
    target: 'es2022',
    cssTarget: 'esnext',
    modulePreload: false,
    chunkSizeWarningLimit: 3000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});

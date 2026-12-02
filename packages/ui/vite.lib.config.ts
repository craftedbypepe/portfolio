// Library build for @portfolio/ui (SIE-143). Bundles the source to ESM with explicit .js specifiers so Node,
// Vite and Storybook can all import dist/. Dependencies stay external; one output module per source module.
import { isAbsolute } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    minify: false,
    lib: { entry: 'src/index.ts', formats: ['es'] },
    rolldownOptions: {
      // Every bare specifier (react, radix-ui, ai, …) is a dependency and is resolved by the consumer.
      external: (id) => !id.startsWith('.') && !isAbsolute(id) && !id.startsWith('\0'),
      output: {
        preserveModules: true,
        preserveModulesRoot: 'src',
        entryFileNames: '[name].js',
      },
    },
  },
});

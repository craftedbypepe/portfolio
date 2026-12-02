import { defineConfig } from 'vitest/config';

// Core tests run in Node; renderer tests opt into jsdom with a file comment. The parity suite runs in both.
export default defineConfig({
  test: { environment: 'node', include: ['src/**/*.test.{ts,tsx}'] },
});

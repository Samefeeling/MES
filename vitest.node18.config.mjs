// Tests on Node 18 (the SharePoint Framework toolchain's Node). The root
// devDependency vitest 4 needs Node 20+, so this runs the suite with the
// vitest 3 that assembly/ already installs (npm run setup:assembly), and
// points the tests' `import ... from 'vitest'` at that same copy.
import { fileURLToPath } from 'node:url';
import { defineConfig } from './assembly/node_modules/vitest/dist/config.js';

const vitest = fileURLToPath(new URL('./assembly/node_modules/vitest/dist/index.js', import.meta.url));

export default defineConfig({
  resolve: { alias: { vitest } },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
});

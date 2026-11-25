import { defineConfig } from 'vitest/config';

/**
 * @hakistack/formspec runs as plain Node tests: the core is framework-agnostic, so no TestBed and no DOM
 * environment. `environment: 'node'` also proves the core never touches browser globals at runtime.
 */
export default defineConfig({
  test: {
    name: 'formspec',
    environment: 'node',
    include: ['projects/hakistack/formspec/{src,conformance,examples}/**/*.spec.ts'],
  },
});

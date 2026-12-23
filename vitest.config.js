import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.js', 'test/integration/**/*.test.js'],
    setupFiles: ['test/setup.js'],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});

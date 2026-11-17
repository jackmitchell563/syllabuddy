import { defineConfig } from 'vitest/config';

// Unit tests only. Browser tests live in test/e2e and run with Playwright.
// DOM tests opt in per file with:  // @vitest-environment jsdom
export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.ts', 'test/unit/**/*.test.tsx'],
    environment: 'node',
    // The engine's random-course property tests take several seconds each on a busy machine.
    testTimeout: 30_000,
    // jsdom 27 loads ES modules with require(); Node 22.11 needs this flag for that.
    execArgv: ['--experimental-require-module', '--disable-warning=ExperimentalWarning'],
  },
});

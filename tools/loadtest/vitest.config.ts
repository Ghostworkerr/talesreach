import { defineConfig } from "vitest/config";

// The load test is slow (about half a minute), so it is not part of `npm run check`.
// Run it with `npm run loadtest`.
export default defineConfig({
  test: {
    include: ["tools/loadtest/**/*.load.ts"],
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});

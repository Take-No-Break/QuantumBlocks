import { defineConfig } from "vitest/config";

// Tests spawn the server and the CLI as Node processes, which takes a few seconds each.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});

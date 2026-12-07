import { defineConfig } from "vitest/config";

/**
 * Keep native SQLite migration tests reliable on Windows CI.
 * Concurrent SQLite backups and filesystem cleanup on the Windows runner
 * can hit per-test deadlines even when the same assertions pass in isolation.
 * Limit CI I/O contention without weakening assertions or skipping any suites.
 */
export default defineConfig({
  test: {
    maxWorkers: process.env.CI ? (process.platform === "win32" ? 1 : 4) : undefined,
  },
});

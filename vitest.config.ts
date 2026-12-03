import { defineConfig } from "vitest/config";

// The plain modules are tested in Node, with no Electron. The end-to-end tests (*.e2e.test.ts) start
// the built app (build/main.js, made by `npm run build`) with Playwright's Electron support, on a board
// of its own in a temporary folder.
//
// The files run one after the other, so that two copies of the app never start at the same moment
// (how the app is started for a test, and why, is in test/launchApp.ts). The plain modules take
// milliseconds, so the suite is barely slower.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/build/**", "**/out/**"],
    fileParallelism: false,
    testTimeout: process.platform === "win32" ? 60_000 : 30_000,
    hookTimeout: process.platform === "win32" ? 90_000 : 60_000
  }
});

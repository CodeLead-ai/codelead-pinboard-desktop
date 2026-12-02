import { defineConfig } from "vitest/config";

// The plain modules are tested in Node, with no Electron. The end-to-end test (app.e2e.test.ts) starts
// the built app (build/main.js, made by `npm run build`) with Playwright's Electron support, on a board
// of its own in a temporary folder.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/build/**", "**/out/**"],
    testTimeout: process.platform === "win32" ? 60_000 : 30_000,
    hookTimeout: process.platform === "win32" ? 90_000 : 60_000
  }
});

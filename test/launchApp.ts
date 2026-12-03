import { _electron, type ElectronApplication } from "playwright";

/**
 * Starts the built app with Playwright's Electron support, and waits until it is up (`ready`: the
 * page the test needs first).
 *
 * Playwright finds Electron itself (no `executablePath`): it then starts the app with its own loader,
 * which holds the app's `ready` until Playwright is attached. Given an `executablePath`, Playwright
 * starts the app without that loader, the app makes its window and its board's view while
 * Playwright attaches to the pages, and now and then the start never completes (its launch timeout;
 * seen 2026-12-02 on macOS in about one start of three, with the board's preload on and off alike,
 * while the same built app started without Playwright opened its board 20 times out of 20).
 *
 * A start that still does not come up in time is ended and made again, at most three times; a real
 * failure to start still fails, after the third.
 */
export async function launchApp(options: { args: string[]; env: Record<string, string> }, ready: (app: ElectronApplication) => Promise<unknown>, attempts = 3): Promise<ElectronApplication> {
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let app: ElectronApplication | undefined;
    try {
      app = await _electron.launch({ ...options, timeout: 20_000 });
      await ready(app);
      return app;
    } catch (error) {
      last = error;
      await app?.close().catch(() => undefined);
    }
  }
  throw last;
}

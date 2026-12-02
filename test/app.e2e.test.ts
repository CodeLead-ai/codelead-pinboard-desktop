import { spawn } from "node:child_process";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardContext, createCard, createCards, defaultParticipants, initBoard, updateCard, type BoardContext } from "@codelead/pinboard/core";

/**
 * The built app (build/main.js, `npm run build`), started by Playwright's Electron support on boards
 * made by the package's core in a temporary folder, with its own user-data folder there too. With
 * PINBOARD_DESKTOP_TEST=1 the app records what it would hand to the system (a browser, the editor, a
 * dialog) instead of doing it, answers its questions as the test says (Cancel unless told), and
 * exposes what its tray shows; everything else is the app as it runs.
 */
const appFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronPath = createRequire(import.meta.url)("electron") as string;
const PEOPLE = [
  { id: "robin", kind: "person" as const, name: "Robin" },
  { id: "claude", kind: "agent" as const, name: "Claude Code" }
];

interface TrayShown {
  title: string;
  tooltip: string;
  lines: [string, string];
  menu: string[];
}
interface Recorded {
  told: Array<{ message: string; detail: string }>;
  asked: number;
  questions: Array<{ message: string; detail: string; buttons: [string, string] }>;
  opened: string[];
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string, timeoutMs = 10_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last = await read();
  while (!done(last)) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    last = await read();
  }
  return last;
}

function makeBoard(base: string, name: string): { root: string; dir: string; ctx: BoardContext } {
  const root = path.join(base, name);
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "plan.md"), "# The plan\n\nTwo options.\n");
  const dir = path.join(root, "docs", "codelead", "board");
  const ctx = boardContext({ dir, root });
  initBoard(ctx, { name: `${name}-workspace`, participants: PEOPLE });
  return { root, dir, ctx };
}

/** Whether something accepts a connection at this address. */
function answers(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(1500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

describe("the desktop app", () => {
  let base = "";
  let userData = "";
  let first: ReturnType<typeof makeBoard>;
  let second: ReturnType<typeof makeBoard>;
  let app: ElectronApplication;
  let page: Page;
  let boardUrl = "";
  const env: Record<string, string> = {};

  const tray = (): Promise<TrayShown> => app.evaluate(() => (globalThis as unknown as { __pinboardDesktop: { tray(): TrayShown } }).__pinboardDesktop.tray());
  const recorded = (): Promise<Recorded> => app.evaluate(() => (globalThis as unknown as { __pinboardDesktop: { recorded(): Recorded } }).__pinboardDesktop.recorded());
  const shownBoard = (): Promise<{ dir: string; url: string; name: string } | null> =>
    app.evaluate(() => (globalThis as unknown as { __pinboardDesktop: { board(): { dir: string; url: string; name: string } | null } }).__pinboardDesktop.board());

  /** Starts the app a second time, as a person would, and waits for that second process to end. */
  const startAgain = (folder: string): Promise<number | null> =>
    new Promise((resolve, reject) => {
      const child = spawn(electronPath, [appFolder, folder], { env, stdio: "ignore" });
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error("the second start did not end"));
      }, 20_000);
      child.once("exit", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });

  beforeAll(async () => {
    if (!fs.existsSync(path.join(appFolder, "build", "main.js"))) throw new Error("The app is not built: run `npm run build` (npm test does it).");
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-e2e-"));
    userData = path.join(base, "user-data");
    first = makeBoard(base, "first");
    second = makeBoard(base, "second");
    createCards(first.ctx, "robin", [{ type: "decision", title: "Pick the cache strategy", column: "pinned", fields: { ask: "A cache in memory or none? I recommend memory." } }], { tagCreator: false });
    createCards(
      first.ctx,
      "robin",
      [{ type: "task", title: "Write the cache layer", description: "The notes are in [the guide](https://example.invalid/guide).", attachments: [{ path: "docs/plan.md", lines: "3" }] }],
      { tagCreator: false }
    );
    createCards(first.ctx, "robin", [{ type: "decision", title: "Name the app", fields: { decided: "Pinboard" } }], { tagCreator: false });
    createCards(second.ctx, "robin", [{ type: "note", title: "The second board's card" }], { tagCreator: false });

    for (const [key, value] of Object.entries(process.env)) if (value !== undefined && key !== "ELECTRON_RUN_AS_NODE") env[key] = value;
    env.PINBOARD_DESKTOP_TEST = "1";
    env.PINBOARD_DESKTOP_USER_DATA = userData;

    app = await _electron.launch({ executablePath: electronPath, args: [appFolder, first.dir], env, timeout: 30_000 });
    page = await app.firstWindow();
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//, { timeout: 15_000 });
    boardUrl = page.url();
  }, 60_000);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });

  it("shows the board's page from its own server on 127.0.0.1", async () => {
    await page.locator(".tile-title", { hasText: "Pick the cache strategy" }).waitFor({ timeout: 10_000 });
    await page.locator(".tile-title", { hasText: "Write the cache layer" }).waitFor();
    expect(new URL(boardUrl).hostname).toBe("127.0.0.1");
    // The page's own title (the board's name, and the count of what is new when there is any) is the window's.
    expect(await page.title()).toBe("Pinboard · first-workspace");
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.getTitle()))).toEqual(["Pinboard · first-workspace"]);
  });

  it("listens on this machine only", async () => {
    const port = Number(new URL(boardUrl).port);
    expect(await answers("127.0.0.1", port)).toBe(true);
    const outward = Object.values(os.networkInterfaces())
      .flat()
      .find((entry) => entry !== undefined && entry.family === "IPv4" && !entry.internal);
    if (outward) expect(await answers(outward.address, port)).toBe(false);
  });

  it("shows the two counts in the tray, the same as the page shows", async () => {
    const shown = await until(tray, (words) => words.lines[0] !== "Reading the board…", "the first counts");
    expect(shown.title).toBe("1 to decide");
    expect(shown.lines).toEqual(["No card is addressed to you", "1 decision waits on you"]);
    expect(shown.tooltip).toBe("Pinboard · first-workspace: 1 to decide");
    expect(shown.menu).toEqual([
      "first-workspace",
      "No card is addressed to you",
      "1 decision waits on you",
      "",
      "Show the board",
      "Open a board folder…",
      "Recent boards",
      "",
      "Quit"
    ]);
    expect(await page.getByTestId("tile-mention").count()).toBe(0);
  });

  it("counts a card addressed to the person as soon as the core writes it, as the page's @you does", async () => {
    createCard(first.ctx, "claude", { type: "question", title: "Which TTL?", description: "@robin which TTL should the cache use?" });
    const shown = await until(tray, (words) => words.title === "1 for you · 1 to decide", "the addressed card in the tray");
    expect(shown.lines).toEqual(["1 card is addressed to you", "1 decision waits on you"]);
    await page.locator(".tile[data-card='4'] [data-testid='tile-mention']").waitFor({ timeout: 10_000 });
    expect(await page.getByTestId("tile-mention").count()).toBe(1);
  });

  it("drops a decision from the count once it is decided, as the page does", async () => {
    updateCard(first.ctx, 1, { as: "robin", changes: { fields: { decided: "A cache in memory" } } });
    const shown = await until(tray, (words) => words.title === "1 for you", "the decision taken");
    expect(shown.lines).toEqual(["1 card is addressed to you", "No decision waits on you"]);
    await page.locator(".tile[data-card='1'] [data-testid='tile-decided']").waitFor({ timeout: 10_000 });
  });

  it("runs the page as a plain browser page: no Node, a sandboxed renderer, no preload", async () => {
    expect(await page.evaluate(() => [typeof (globalThis as Record<string, unknown>).require, typeof (globalThis as Record<string, unknown>).process, typeof (globalThis as Record<string, unknown>).module])).toEqual([
      "undefined",
      "undefined",
      "undefined"
    ]);
    const preferences = await app.evaluate(() => (globalThis as unknown as { __pinboardDesktop: { preferences(): Record<string, unknown> } }).__pinboardDesktop.preferences());
    expect(preferences).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true });
    expect(preferences.preload).toBeUndefined();
    const sandboxed = await app.evaluate(({ app: electronApp, BrowserWindow }) => {
      const pid = BrowserWindow.getAllWindows()[0]!.webContents.getOSProcessId();
      return electronApp.getAppMetrics().find((metric) => metric.pid === pid)?.sandboxed;
    });
    if (process.platform !== "linux") expect(sandboxed).toBe(true);
    expect(await page.evaluate(() => Notification.requestPermission())).toBe("denied");
  });

  /** Where the window is, as the app's main process reads it (Playwright's own page keeps waiting for a navigation the app refused). */
  const windowAt = (): Promise<{ url: string; loading: boolean; windows: number }> =>
    app.evaluate(({ BrowserWindow }) => {
      const all = BrowserWindow.getAllWindows();
      return { url: all[0]!.webContents.getURL(), loading: all[0]!.webContents.isLoading(), windows: all.length };
    });

  it("hands a click on an external link to the system, and the window stays on the board", async () => {
    await page.locator(".tile[data-card='2']").click();
    const link = page.getByTestId("panel-description").getByRole("link", { name: "the guide" });
    await link.waitFor();
    await link.click();
    await until(recorded, (seen) => seen.opened.includes("https://example.invalid/guide"), "the link handed to the system");
    const at = await windowAt();
    expect(new URL(at.url).origin).toBe(new URL(boardUrl).origin);
    expect(at.windows).toBe(1);
  });

  it("opens a card's file in the editor through the system (the page's vscode://file link)", async () => {
    const attachment = page.getByTestId("panel-attachments").getByRole("link", { name: "docs/plan.md:3" });
    await attachment.waitFor();
    const href = (await attachment.getAttribute("href")) ?? "";
    expect(href).toMatch(/^vscode:\/\/file\/.+\/docs\/plan\.md:3$/);
    await attachment.click({ noWaitAfter: true });
    await until(recorded, (seen) => seen.opened.includes(href), "the editor link handed to the system");
    expect(new URL((await windowAt()).url).origin).toBe(new URL(boardUrl).origin);
  });

  it("refuses to take the window anywhere else: a web address goes to the system, another scheme nowhere", async () => {
    const assign = (target: string): Promise<void> =>
      page.evaluate((address) => {
        window.location.href = address;
      }, target);
    await assign("https://example.invalid/away");
    await until(recorded, (seen) => seen.opened.includes("https://example.invalid/away"), "the navigation handed to the system");
    const before = (await recorded()).opened.length;
    await assign("vscode://some.extension/run?command=x");
    await assign("file:///etc/hosts");
    await assign("javascript:void(0)");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect((await recorded()).opened.length).toBe(before);
    const at = await windowAt();
    expect(new URL(at.url).origin).toBe(new URL(boardUrl).origin);
    expect(at.loading).toBe(false);
    expect(await page.evaluate(() => document.querySelectorAll(".tile").length)).toBeGreaterThan(0);
    // A fresh load of the board, so that Playwright stops waiting for the navigations the app refused.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.reload());
    await page.locator(".tile-title", { hasText: "Pick the cache strategy" }).waitFor({ timeout: 10_000 });
  });

  it("lets no request of its session leave for anywhere but the board's own server", async () => {
    let hits = 0;
    const other = http.createServer((_req, res) => {
      hits += 1;
      res.end("ok");
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/pixel`;
    try {
      const fromSession = await app.evaluate(async ({ session }, url) => {
        try {
          const response = await session.defaultSession.fetch(url);
          return `fetched ${response.status}`;
        } catch (error) {
          return `refused: ${error instanceof Error ? error.message : String(error)}`;
        }
      }, otherUrl);
      expect(fromSession).toMatch(/^refused: /);
      const own = await app.evaluate(async ({ session }, url) => (await session.defaultSession.fetch(url)).status, new URL("api/board", boardUrl).toString());
      expect(own).toBe(200);
      expect(hits).toBe(0);
    } finally {
      await new Promise((resolve) => other.close(resolve));
    }
  });

  it("is one app per user: a second start opens its folder in the first window, and ends", async () => {
    expect(await startAgain(second.dir)).toBe(0);
    const shown = await until(shownBoard, (current) => current?.name === "second-workspace", "the second board in the first app");
    expect(shown?.dir).toBe(second.dir);
    await page.waitForURL((url) => url.toString() === shown?.url, { timeout: 10_000 });
    await page.locator(".tile-title", { hasText: "The second board's card" }).waitFor({ timeout: 10_000 });
    expect(app.windows()).toHaveLength(1);
    const words = await until(tray, (current) => current.lines[0] === "No card is addressed to you" && current.menu[0] === "second-workspace", "the second board's counts");
    expect(words.title).toBe("");
  });

  it("offers to create a board in a folder that has none, and on Cancel writes nothing and keeps the board it shows", async () => {
    const plain = path.join(base, "plain-folder");
    fs.mkdirSync(plain);
    expect(await startAgain(plain)).toBe(0);
    const seen = await until(recorded, (current) => current.questions.length > 0, "the offer");
    expect(seen.questions).toHaveLength(1);
    const offer = seen.questions[0]!;
    expect(offer.message).toBe("Create a board in this folder?");
    expect(offer.buttons).toEqual(["Create the Board", "Cancel"]);
    expect(offer.detail).toContain(`There is no board in ${plain} yet.`);
    for (const words of ["docs/codelead/board, inside the folder you chose", "board.json", "AGENTS.md", "events.jsonl", "items", "plain-folder-workspace"]) expect(offer.detail).toContain(words);
    expect(fs.readdirSync(plain)).toEqual([]);
    expect(seen.told).toEqual([]);
    expect((await shownBoard())?.name).toBe("second-workspace");
  });

  it("refuses what is not a folder, in words, and keeps the board it shows", async () => {
    const file = path.join(base, "notes.txt");
    fs.writeFileSync(file, "notes\n");
    expect(await startAgain(file)).toBe(0);
    const seen = await until(recorded, (current) => current.told.length > 0, "the refusal");
    expect(seen.told[0]!.message).toBe("That folder is not a board");
    expect(seen.told[0]!.detail).toContain(`There is no folder at ${file}.`);
    expect(seen.told[0]!.detail).toContain("A board folder holds board.json");
    expect(seen.questions).toHaveLength(1);
    expect((await shownBoard())?.name).toBe("second-workspace");
  });

  it("keeps the boards opened before in its own user-data folder, never in a board's", async () => {
    const recent = JSON.parse(fs.readFileSync(path.join(userData, "recent-boards.json"), "utf8")) as { boards: Array<{ dir: string; name: string }> };
    expect(recent.boards.map((entry) => entry.name)).toEqual(["second-workspace", "first-workspace"]);
    for (const board of [first, second]) {
      expect(fs.readdirSync(board.dir).sort()).toEqual([".gitignore", "AGENTS.md", "board.json", "cursors", "events.jsonl", "items"]);
    }
  });

  it("keeps the board open when the window is closed, and shows it again", async () => {
    const port = Number(new URL((await shownBoard())!.url).port);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    const hidden = await until(
      () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.isVisible())),
      (visible) => visible.length === 1 && visible[0] === false,
      "the window hidden"
    );
    expect(hidden).toEqual([false]);
    expect(await answers("127.0.0.1", port)).toBe(true);
    expect((await tray()).menu[0]).toBe("second-workspace");
    // What a click on the dock (macOS) does; the tray's "Show the board" calls the same.
    await app.evaluate(({ app: electronApp }) => {
      electronApp.emit("activate");
    });
    await until(
      () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.isVisible())),
      (visible) => visible.length === 1 && visible[0] === true,
      "the window shown again"
    );
  });

  it("creates the board when the person says Create the Board, and opens it", async () => {
    await app.evaluate(() => (globalThis as unknown as { __pinboardDesktop: { answer(yes: boolean): void } }).__pinboardDesktop.answer(true));
    const fresh = path.join(base, "new-project");
    fs.mkdirSync(fresh);
    expect(await startAgain(fresh)).toBe(0);
    const dir = path.join(fresh, "docs", "codelead", "board");
    const shown = await until(shownBoard, (current) => current?.name === "new-project-workspace", "the new board in the window");
    expect(shown?.dir).toBe(dir);
    expect((await recorded()).questions).toHaveLength(2);
    expect(fs.readdirSync(fresh)).toEqual(["docs"]);
    expect(fs.readdirSync(dir).sort()).toEqual([".gitignore", "AGENTS.md", "board.json", "cursors", "events.jsonl", "items"]);
    const config = JSON.parse(fs.readFileSync(path.join(dir, "board.json"), "utf8")) as { name: string; participants: unknown[] };
    expect(config.name).toBe("new-project-workspace");
    // This computer's user as the person and the package's default agent, as `pinboard init` takes them.
    expect(config.participants).toEqual(defaultParticipants());
    await page.waitForURL((url) => url.toString() === shown?.url, { timeout: 10_000 });
    await until(() => page.title(), (title) => title === "Pinboard · new-project-workspace", "the new board's page");
    await until(tray, (current) => current.menu[0] === "new-project-workspace" && current.lines[0] === "No card is addressed to you", "the new board's counts");
  });

  it("gives the window and the Dock the app's icon (build/icon.png, 512 pixels)", async () => {
    const size = await app.evaluate(() => (globalThis as unknown as { __pinboardDesktop: { appIcon(): { width: number; height: number } | null } }).__pinboardDesktop.appIcon());
    expect(size).toEqual({ width: 512, height: 512 });
  });

  it("stops the board's server when it quits", async () => {
    const port = Number(new URL((await shownBoard())!.url).port);
    expect(await answers("127.0.0.1", port)).toBe(true);
    await app.close();
    expect(await answers("127.0.0.1", port)).toBe(false);
    const state = JSON.parse(fs.readFileSync(path.join(userData, "app-state.json"), "utf8")) as { port: number; window: { bounds: { width: number } } };
    expect(state.port).toBe(port);
    expect(state.window.bounds.width).toBeGreaterThan(0);
  });
});

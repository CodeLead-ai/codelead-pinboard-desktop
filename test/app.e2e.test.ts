import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardContext, createCard, createCards, initBoard, updateCard, type BoardContext } from "@codelead/pinboard/core";
import { blockText } from "../src/agentWords.js";
import { launcherText } from "../src/launcher.js";
import { launchApp } from "./launchApp.js";

/**
 * The built app (build/main.js, `npm run build`), started by Playwright's Electron support on boards
 * made by the package's core in a temporary folder, with its own user-data folder there too. With
 * PINBOARD_DESKTOP_TEST=1 the app records what it would hand to the system (a browser, the editor, a
 * dialog, the clipboard, a folder to show) instead of doing it, answers its folder dialog as the test
 * says, shows paths under a home folder of the test's and puts the `pinboard` command there, and
 * exposes what its tray shows; everything else is the app as it runs.
 *
 * The window holds two pages: the app's own (pinboard-app://shell: the list of workspaces, New
 * workspace, Manage) and the board's (http://127.0.0.1:<port>, the package's page in a view of its
 * own beside the list).
 *
 * PINBOARD_DESKTOP_SCREENS=<folder> also saves pictures of the whole window there (1440 × 900).
 */
const appFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronPath = createRequire(import.meta.url)("electron") as string;
const SCREENS = process.env.PINBOARD_DESKTOP_SCREENS ? path.resolve(appFolder, process.env.PINBOARD_DESKTOP_SCREENS) : undefined;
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
  opened: string[];
  copied: string[];
  revealed: string[];
  openedPaths: string[];
  filesAsked: number;
}
interface StoredWorkspace {
  dir: string;
  name: string;
  projects: Array<{ name: string; folder: string; createdFiles?: string[] }>;
}
type Hook = Record<string, (...args: unknown[]) => unknown>;

async function until<T>(read: () => Promise<T> | T, done: (value: T) => boolean, what: string, timeoutMs = 10_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last = await read();
  while (!done(last)) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    last = await read();
  }
  return last;
}

/**
 * A repository with a board made by the package's core: in docs/codelead/board, where boards were made
 * before (the default here, so that the boards of the first tests are such boards), or in another
 * folder (docs/pinboard, where `pinboard init` and the app make one now).
 */
function makeBoard(
  base: string,
  name: string,
  boardName = `${name}-workspace`,
  options: { folder?: string; participants?: typeof PEOPLE; command?: string } = {}
): { root: string; dir: string; ctx: BoardContext } {
  const root = path.join(base, name);
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "plan.md"), "# The plan\n\nTwo options.\n");
  const dir = path.join(root, ...(options.folder ?? "docs/codelead/board").split("/"));
  const ctx = boardContext({ dir, root });
  initBoard(ctx, { name: boardName, participants: options.participants ?? PEOPLE, ...(options.command ? { command: options.command } : {}) });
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

/** Every file under a folder with its size and time, to tell that nothing in it changed. */
function snapshot(folder: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const stat = fs.statSync(full);
        out.push(`${path.relative(folder, full)} ${stat.size} ${stat.mtimeMs}`);
      }
    }
  };
  walk(folder);
  return out.sort();
}

/**
 * The app's environment in the test: its own user-data folder, a home folder of the test's, and a
 * PATH and a shell of the test's. The PATH is made of folders in the test's temporary folder (by
 * default two that stand for /usr/bin and /bin and do not exist), so that the app never looks in a
 * real folder of this machine's PATH; the shell is a name only, never run.
 */
function environment(userData: string, home: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && key !== "ELECTRON_RUN_AS_NODE") env[key] = value;
  env.PINBOARD_DESKTOP_TEST = "1";
  env.PINBOARD_DESKTOP_USER_DATA = userData;
  env.PINBOARD_DESKTOP_HOME = home;
  env.PINBOARD_DESKTOP_USER_NAME = "robin";
  env.PINBOARD_DESKTOP_PATH = [path.join(home, "..", "system", "usr", "bin"), path.join(home, "..", "system", "bin")].join(path.delimiter);
  env.PINBOARD_DESKTOP_SHELL = "/bin/zsh";
  return { ...env, ...extra };
}

/** The app as a test drives it: its two pages, and the main process's test hook. */
class Driven {
  public constructor(public readonly app: ElectronApplication) {}

  public hook<T>(name: string, ...args: unknown[]): Promise<T> {
    return this.app.evaluate((_electron, [method, rest]) => (globalThis as unknown as { __pinboardDesktop: Hook }).__pinboardDesktop[method as string]!(...(rest as unknown[])), [name, args] as const) as Promise<T>;
  }

  public tray(): Promise<TrayShown> {
    return this.hook<TrayShown>("tray");
  }
  public recorded(): Promise<Recorded> {
    return this.hook<Recorded>("recorded");
  }
  public shownBoard(): Promise<{ dir: string; url: string; name: string } | null> {
    return this.hook("board");
  }
  public workspaces(): Promise<StoredWorkspace[]> {
    return this.hook("workspaces");
  }
  public boardVisible(): Promise<boolean> {
    return this.hook<{ visible: boolean } | null>("boardShown").then((shown) => shown?.visible === true);
  }

  /** The app's own page (the list, the steps). */
  public async shell(): Promise<Page> {
    return until(
      () => this.app.windows().find((page) => page.url().startsWith("pinboard-app://shell/")),
      (page) => page !== undefined,
      "the app's own page"
    ) as Promise<Page>;
  }

  /** The board's page, once a board is open. */
  public async board(): Promise<Page> {
    return until(
      () => this.app.windows().find((page) => page.url().startsWith("http://127.0.0.1:")),
      (page) => page !== undefined,
      "the board's page"
    ) as Promise<Page>;
  }

  /** The board view's web contents, as the main process sees it. */
  public boardContents<T>(read: string): Promise<T> {
    return this.app.evaluate(({ webContents }, body) => {
      const contents = webContents.getAllWebContents().find((entry) => entry.getURL().startsWith("http://127.0.0.1:"));
      return new Function("contents", body)(contents) as unknown;
    }, read) as Promise<T>;
  }

  /** Clicks an item of the application's menu, as the person would (File → The pinboard Command…). */
  public async menu(top: string, label: string): Promise<void> {
    await this.app.evaluate(
      ({ Menu }, [topLabel, itemLabel]) => {
        const item = Menu.getApplicationMenu()
          ?.items.find((entry) => entry.label === topLabel)
          ?.submenu?.items.find((entry) => entry.label === itemLabel);
        if (!item) throw new Error(`There is no ${topLabel} → ${itemLabel}.`);
        item.click();
      },
      [top, label] as const
    );
  }

  /** A picture of the whole window (the app's page, with the board's view drawn where it is), when PINBOARD_DESKTOP_SCREENS asks for them. */
  public async picture(name: string): Promise<void> {
    if (!SCREENS) return;
    fs.mkdirSync(SCREENS, { recursive: true });
    const shell = await this.shell();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const png = await this.hook<string | null>("capture");
    const shown = await this.hook<{ visible: boolean; bounds: { x: number; y: number; width: number; height: number } } | null>("boardShown");
    if (png && shown?.visible) {
      await shell.evaluate(
        ({ data, bounds }) =>
          new Promise<void>((resolve) => {
            const image = document.createElement("img");
            image.id = "test-board-picture";
            Object.assign(image.style, { position: "fixed", left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px`, zIndex: "99999" });
            image.onload = () => resolve();
            image.src = `data:image/png;base64,${data}`;
            document.body.appendChild(image);
          }),
        { data: png, bounds: shown.bounds }
      );
    }
    await shell.screenshot({ path: path.join(SCREENS, `${name}.png`), scale: "css" });
    await shell.evaluate(() => document.getElementById("test-board-picture")?.remove());
  }
}

describe("the desktop app on a board", () => {
  let base = "";
  let userData = "";
  let home = "";
  let first: ReturnType<typeof makeBoard>;
  let second: ReturnType<typeof makeBoard>;
  let driven: Driven;
  let app: ElectronApplication;
  let page: Page;
  let boardUrl = "";
  let env: Record<string, string> = {};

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
    home = path.join(base, "home");
    fs.mkdirSync(home, { recursive: true });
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
    // The app's list before workspaces: the second board, opened once. It becomes a workspace at the first start.
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(path.join(userData, "recent-boards.json"), `${JSON.stringify({ schema: "pinboard.desktop.recent/1", boards: [{ dir: second.dir, name: "second-workspace", opened: "2026-11-30T10:00:00Z" }] })}\n`);

    env = environment(userData, home);
    app = await launchApp({ args: [appFolder, first.dir], env }, (started) => new Driven(started).board());
    driven = new Driven(app);
    page = await driven.board();
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//, { timeout: 15_000 });
    boardUrl = page.url();
  }, 120_000);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });

  it("shows the board's page from its own server on 127.0.0.1, beside the list of workspaces", async () => {
    await page.locator(".tile-title", { hasText: "Pick the cache strategy" }).waitFor({ timeout: 10_000 });
    await page.locator(".tile-title", { hasText: "Write the cache layer" }).waitFor();
    expect(new URL(boardUrl).hostname).toBe("127.0.0.1");
    // The page's own title (the board's name, and the count of what is new when there is any) is the window's.
    expect(await page.title()).toBe("Pinboard · first-workspace");
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.getTitle()))).toEqual(["Pinboard · first-workspace"]);
    const shell = await driven.shell();
    await shell.locator(".pd-row[aria-current='true'] .pd-row-name", { hasText: "first-workspace" }).waitFor();
    // The board beside the list: the list is 260 px wide.
    const shown = await driven.hook<{ visible: boolean; bounds: { x: number } }>("boardShown");
    expect(shown).toMatchObject({ visible: true, bounds: { x: 260 } });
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
    const shown = await until(() => driven.tray(), (words) => words.lines[0] !== "Reading the board…", "the first counts");
    expect(shown.title).toBe("1 to decide");
    expect(shown.lines).toEqual(["No card is addressed to you", "1 decision waits on you"]);
    expect(shown.tooltip).toBe("Pinboard · first-workspace: 1 to decide");
    expect(shown.menu).toEqual(["first-workspace", "No card is addressed to you", "1 decision waits on you", "", "Show the board", "New workspace…", "Workspaces", "", "Quit"]);
    expect(await page.getByTestId("tile-mention").count()).toBe(0);
  });

  it("counts a card addressed to the person as soon as the core writes it, as the page's @you does, in the tray and in the list", async () => {
    createCard(first.ctx, "claude", { type: "question", title: "Which TTL?", description: "@robin which TTL should the cache use?" });
    const shown = await until(() => driven.tray(), (words) => words.title === "1 for you · 1 to decide", "the addressed card in the tray");
    expect(shown.lines).toEqual(["1 card is addressed to you", "1 decision waits on you"]);
    await page.locator(".tile[data-card='4'] [data-testid='tile-mention']").waitFor({ timeout: 10_000 });
    expect(await page.getByTestId("tile-mention").count()).toBe(1);
    const shell = await driven.shell();
    await shell.locator(".pd-row[data-workspace='first-workspace'] .pd-count-you", { hasText: "1 for you" }).waitFor({ timeout: 10_000 });
    await shell.locator(".pd-row[data-workspace='first-workspace'] .pd-count-decide", { hasText: "1 to decide" }).waitFor();
  });

  it("drops a decision from the count once it is decided, as the page does", async () => {
    updateCard(first.ctx, 1, { as: "robin", changes: { fields: { decided: "A cache in memory" } } });
    const shown = await until(() => driven.tray(), (words) => words.title === "1 for you", "the decision taken");
    expect(shown.lines).toEqual(["1 card is addressed to you", "No decision waits on you"]);
    await page.locator(".tile[data-card='1'] [data-testid='tile-decided']").waitFor({ timeout: 10_000 });
  });

  it("runs the board's page as a plain browser page (no Node, sandboxed) with the attachment bridge alone, and the app's page with one bridge and no Node", async () => {
    expect(await page.evaluate(() => [typeof (globalThis as Record<string, unknown>).require, typeof (globalThis as Record<string, unknown>).process, typeof (globalThis as Record<string, unknown>).module])).toEqual([
      "undefined",
      "undefined",
      "undefined"
    ]);
    expect(await page.evaluate(() => typeof (globalThis as Record<string, unknown>).pinboard)).toBe("undefined");
    // The board page's one bridge: the package's window.pinboardHost, four functions, nothing else.
    expect(await page.evaluate(() => Object.keys((globalThis as unknown as { pinboardHost?: Record<string, unknown> }).pinboardHost ?? {}).sort())).toEqual(["openFile", "pathOfFile", "pickFiles", "showInFolder"]);
    expect(await page.evaluate(() => typeof (globalThis as Record<string, unknown>).ipcRenderer)).toBe("undefined");
    const preferences = await driven.hook<Record<string, unknown>>("preferences");
    expect(preferences).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true });
    expect(preferences.preload).toBeUndefined();
    expect(await driven.hook<Record<string, unknown>>("boardPreferences")).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true, preload: "board-preload.cjs" });
    const sandboxed = await app.evaluate(({ app: electronApp, webContents }) => {
      const pid = webContents
        .getAllWebContents()
        .find((entry) => entry.getURL().startsWith("http://127.0.0.1:"))!
        .getOSProcessId();
      return electronApp.getAppMetrics().find((metric) => metric.pid === pid)?.sandboxed;
    });
    if (process.platform !== "linux") expect(sandboxed).toBe(true);
    expect(await page.evaluate(() => Notification.requestPermission())).toBe("denied");
    const shell = await driven.shell();
    expect(await shell.evaluate(() => [typeof (globalThis as Record<string, unknown>).require, typeof (globalThis as Record<string, unknown>).process, Object.keys((globalThis as unknown as { pinboard?: Record<string, unknown> }).pinboard ?? {}).sort()])).toEqual([
      "undefined",
      "undefined",
      ["call", "onRequest", "onState"]
    ]);
  });

  /** Where the board's view is, as the app's main process reads it (Playwright's own page keeps waiting for a navigation the app refused). */
  const boardAt = (): Promise<{ url: string; loading: boolean; windows: number }> =>
    app.evaluate(({ BrowserWindow, webContents }) => {
      const contents = webContents.getAllWebContents().find((entry) => entry.getURL().startsWith("http://127.0.0.1:"))!;
      return { url: contents.getURL(), loading: contents.isLoading(), windows: BrowserWindow.getAllWindows().length };
    });

  it("hands a click on an external link to the system, and the window stays on the board", async () => {
    await page.locator(".tile[data-card='2']").click();
    const link = page.getByTestId("panel-description").getByRole("link", { name: "the guide" });
    await link.waitFor();
    await link.click();
    await until(() => driven.recorded(), (seen) => seen.opened.includes("https://example.invalid/guide"), "the link handed to the system");
    const at = await boardAt();
    expect(new URL(at.url).origin).toBe(new URL(boardUrl).origin);
    expect(at.windows).toBe(1);
  });

  it("opens a card's text file in the editor through the system (the editor's vscode://file link), asked through the bridge", async () => {
    const attachment = page.getByTestId("panel-attachments").getByTestId("attachment-open");
    await attachment.waitFor();
    expect(await attachment.textContent()).toBe("plan.md");
    await attachment.click({ noWaitAfter: true });
    const seen = await until(() => driven.recorded(), (current) => current.opened.some((url) => /^vscode:\/\/file\/.+\/docs\/plan\.md:3$/.test(url)), "the editor link handed to the system");
    expect(seen.openedPaths).toEqual([]);
    expect(new URL((await boardAt()).url).origin).toBe(new URL(boardUrl).origin);
  });

  it("refuses to take the board's view anywhere else: a web address goes to the system, another scheme nowhere", async () => {
    const assign = (target: string): Promise<void> =>
      page.evaluate((address) => {
        window.location.href = address;
      }, target);
    await assign("https://example.invalid/away");
    await until(() => driven.recorded(), (seen) => seen.opened.includes("https://example.invalid/away"), "the navigation handed to the system");
    const before = (await driven.recorded()).opened.length;
    await assign("vscode://some.extension/run?command=x");
    await assign("file:///etc/hosts");
    await assign("javascript:void(0)");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect((await driven.recorded()).opened.length).toBe(before);
    const at = await boardAt();
    expect(new URL(at.url).origin).toBe(new URL(boardUrl).origin);
    expect(at.loading).toBe(false);
    expect(await page.evaluate(() => document.querySelectorAll(".tile").length)).toBeGreaterThan(0);
    // A fresh load of the board, so that Playwright stops waiting for the navigations the app refused.
    await driven.boardContents("contents.reload()");
    await page.locator(".tile-title", { hasText: "Pick the cache strategy" }).waitFor({ timeout: 10_000 });
  });

  it("lets no request of the board's session leave for anywhere but the board's own server", async () => {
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
      // The app's own page has a session of its own, which lets nothing out on the network either.
      const fromShell = await app.evaluate(async ({ session }, url) => {
        try {
          await session.fromPartition("pinboard-shell").fetch(url);
          return "fetched";
        } catch {
          return "refused";
        }
      }, otherUrl);
      expect(fromShell).toBe("refused");
      expect(hits).toBe(0);
    } finally {
      await new Promise((resolve) => other.close(resolve));
    }
  });

  it("is one app per user: a second start opens its folder in the first window, and ends", async () => {
    expect(await startAgain(second.dir)).toBe(0);
    const shown = await until(() => driven.shownBoard(), (current) => current?.name === "second-workspace", "the second board in the first app");
    expect(shown?.dir).toBe(second.dir);
    await page.waitForURL((url) => url.toString() === shown?.url, { timeout: 10_000 });
    await page.locator(".tile-title", { hasText: "The second board's card" }).waitFor({ timeout: 10_000 });
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
    const words = await until(() => driven.tray(), (current) => current.lines[0] === "No card is addressed to you" && current.menu[0] === "second-workspace", "the second board's counts");
    expect(words.title).toBe("");
  });

  it("opens New workspace with the folder filled in for a folder that has no board, and on Cancel writes nothing and keeps the board it shows", async () => {
    const plain = path.join(home, "projects", "plain-folder");
    fs.mkdirSync(plain, { recursive: true });
    expect(await startAgain(plain)).toBe(0);
    const shell = await driven.shell();
    await shell.locator("#folder-shown", { hasText: "~/projects/plain-folder" }).waitFor({ timeout: 10_000 });
    expect(await shell.locator("#workspace-name").inputValue()).toBe("plain-folder");
    expect(await shell.locator("#project-name").inputValue()).toBe("plain-folder");
    expect(await driven.boardVisible()).toBe(false);
    await shell.locator("#flow-cancel").click();
    await until(() => driven.boardVisible(), (visible) => visible, "the board shown again");
    expect(fs.readdirSync(plain)).toEqual([]);
    expect((await driven.recorded()).told).toEqual([]);
    expect((await driven.shownBoard())?.name).toBe("second-workspace");
  });

  it("refuses what is not a folder, in words, and keeps the board it shows", async () => {
    const file = path.join(base, "notes.txt");
    fs.writeFileSync(file, "notes\n");
    expect(await startAgain(file)).toBe(0);
    const seen = await until(() => driven.recorded(), (current) => current.told.length > 0, "the refusal");
    expect(seen.told[0]!.message).toBe("That folder is not a board");
    expect(seen.told[0]!.detail).toContain(`There is no folder at ${file}.`);
    expect(seen.told[0]!.detail).toContain("A board folder holds board.json");
    expect((await driven.shownBoard())?.name).toBe("second-workspace");
  });

  it("does not pick a board in a folder that holds two (docs/pinboard and docs/codelead/board): it says so, and how to choose; nothing is written", async () => {
    const both = makeBoard(base, "both", "both-new", { folder: "docs/pinboard" });
    makeBoard(base, "both", "both-old");
    const before = snapshot(both.root);
    const told = (await driven.recorded()).told.length;
    expect(await startAgain(both.root)).toBe(0);
    const seen = await until(() => driven.recorded(), (current) => current.told.length > told, "the two boards said");
    expect(seen.told.at(-1)).toEqual({
      message: "That folder holds two boards",
      detail: `${both.root} holds two boards, in docs/pinboard and docs/codelead/board. The app opens one board per workspace and does not pick one by itself. Choose the folder of the board you want (docs/pinboard or docs/codelead/board inside it) with Add an existing folder. To stop this question, keep one board: move the folder of the other out of the project.`
    });
    expect(snapshot(both.root)).toEqual(before);
    expect((await driven.workspaces()).some((entry) => entry.name.startsWith("both"))).toBe(false);
    expect((await driven.shownBoard())?.name).toBe("second-workspace");
  });

  it("keeps its workspaces in its own user-data folder, made once from the old recent boards, never in a board's", async () => {
    const stored = JSON.parse(fs.readFileSync(path.join(userData, "workspaces.json"), "utf8")) as { migratedFrom?: string; workspaces: StoredWorkspace[] };
    expect(stored.migratedFrom).toBe("recent-boards.json");
    // The second board came from the old list; the first was given on the command line and added on top.
    expect(stored.workspaces.map((entry) => entry.name)).toEqual(["first-workspace", "second-workspace"]);
    expect(stored.workspaces.map((entry) => entry.projects)).toEqual([[{ name: "first", folder: first.root }], [{ name: "second", folder: second.root }]]);
    // The old file is left as it was.
    expect(JSON.parse(fs.readFileSync(path.join(userData, "recent-boards.json"), "utf8")).boards).toHaveLength(1);
    for (const board of [first, second]) {
      expect(fs.readdirSync(board.dir).sort()).toEqual([".gitignore", "AGENTS.md", "board.json", "cursors", "events.jsonl", "items"]);
    }
    const menu = await driven.hook<Array<{ label: string; items: string[] }>>("applicationMenu");
    const file = menu.find((entry) => entry.label === "File")!;
    expect(file.items.slice(0, 3)).toEqual(["New Workspace…", "Add an Existing Folder…", "Open Recent"]);
  });

  it("keeps the board open when the window is closed, and shows it again", async () => {
    const port = Number(new URL((await driven.shownBoard())!.url).port);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    const hidden = await until(
      () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.isVisible())),
      (visible) => visible.length === 1 && visible[0] === false,
      "the window hidden"
    );
    expect(hidden).toEqual([false]);
    expect(await answers("127.0.0.1", port)).toBe(true);
    expect((await driven.tray()).menu[0]).toBe("second-workspace");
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

  it("gives the window and the Dock the app's icon (build/icon.png, 512 pixels)", async () => {
    expect(await driven.hook("appIcon")).toEqual({ width: 512, height: 512 });
  });

  it("stops the board's server when it quits", async () => {
    const port = Number(new URL((await driven.shownBoard())!.url).port);
    expect(await answers("127.0.0.1", port)).toBe(true);
    await app.close();
    expect(await answers("127.0.0.1", port)).toBe(false);
    const state = JSON.parse(fs.readFileSync(path.join(userData, "app-state.json"), "utf8")) as { port: number; window: { bounds: { width: number } } };
    expect(state.port).toBe(port);
    expect(state.window.bounds.width).toBeGreaterThan(0);
  });
});

describe("workspaces, their projects and their agents", () => {
  let base = "";
  let userData = "";
  let home = "";
  let projects = "";
  let app: ElectronApplication;
  let driven: Driven;
  let shell: Page;
  let myApp = "";
  let website: ReturnType<typeof makeBoard>;
  let websiteApi = "";

  const launcher = (): string => path.join(home, ".local", "bin", "pinboard");
  const runPinboard = (cwd: string, args: string[]): { status: number | null; stdout: string; stderr: string } => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = spawnSync(launcher(), args, { cwd, env, encoding: "utf8", timeout: 20_000 });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const answerFolder = (folder: string | null): Promise<void> => driven.hook("answerFolder", folder);
  const store = async (name: string): Promise<StoredWorkspace> => (await driven.workspaces()).find((entry) => entry.name === name)!;
  /** Every text of the app's page a newcomer reads, gathered screen by screen: none may name CodeLead, which this computer does not have. */
  const newcomerTexts: Array<{ screen: string; text: string }> = [];
  const readScreen = async (screen: string, page: Page = shell): Promise<void> => {
    const text = String(
      await page.evaluate(
        `[document.body.innerText, ...[...document.querySelectorAll("[title], [aria-label], [placeholder], [alt]")].flatMap((element) => ["title", "aria-label", "placeholder", "alt"].map((name) => element.getAttribute(name) ?? ""))].join("\\n")`
      )
    );
    newcomerTexts.push({ screen, text });
  };

  /** The person's own settings file before the app adds its line, and the line the app adds (zsh, ~/.local/bin). */
  const MY_SETTINGS = "# my settings\nexport EDITOR=vim\n";
  const zprofile = (): string => path.join(home, ".zprofile");
  /** A launcher the app wrote once for a copy of the app that is gone (it was moved): the app repairs it at start. */
  const GONE = { runtime: "/Volumes/Gone/Pinboard.app/Contents/MacOS/Pinboard", cli: "/Volumes/Gone/Pinboard.app/Contents/Resources/pinboard-cli/cli.js" };

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-workspaces-"));
    userData = path.join(base, "user-data");
    home = path.join(base, "home");
    projects = path.join(home, "projects");
    fs.mkdirSync(projects, { recursive: true });
    // A machine where no folder of the PATH will do (the PATH is the system's two folders), with a settings file of the person's
    // and, in ~/bin (not on the PATH), the app's launcher for a copy of the app that was moved.
    fs.writeFileSync(zprofile(), MY_SETTINGS);
    fs.mkdirSync(path.join(home, "bin"));
    fs.writeFileSync(path.join(home, "bin", "pinboard"), launcherText({ ...GONE, workspaces: path.join(userData, "workspaces.json") }, process.platform), { mode: 0o755 });
    app = await launchApp({ args: [appFolder], env: environment(userData, home) }, (started) => new Driven(started).shell());
    driven = new Driven(app);
    shell = await driven.shell();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
  }, 120_000);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });

  it("starts with an empty list and says what a workspace is, with New workspace and Add an existing folder", async () => {
    await shell.locator(".pd-title", { hasText: "Start with a workspace" }).waitFor({ timeout: 10_000 });
    await shell.locator(".pd-side-empty", { hasText: "None yet." }).waitFor();
    await readScreen("the empty list");
    expect(await shell.locator("#new-workspace").textContent()).toBe("New workspace");
    expect(await shell.locator("#empty-existing").textContent()).toBe("Add an existing folder");
    expect(await driven.boardVisible()).toBe(false);
    expect(await driven.workspaces()).toEqual([]);
    await driven.picture("01-empty");
  });

  it("repairs its own launcher at start when the app it ran had moved, wherever it is, and records it", () => {
    const repaired = fs.readFileSync(path.join(home, "bin", "pinboard"), "utf8");
    expect(repaired).toContain("# pinboard-desktop-launcher");
    expect(repaired).toContain(electronPath);
    expect(repaired).toContain(path.join(appFolder, "build", "cli.js"));
    expect(repaired).not.toContain(GONE.runtime);
    const record = JSON.parse(fs.readFileSync(path.join(userData, "command.json"), "utf8")) as { repaired: { why: string; file: string; at: string } };
    expect(record.repaired).toMatchObject({ why: "moved", file: path.join(home, "bin", "pinboard") });
    expect(fs.readFileSync(zprofile(), "utf8")).toBe(MY_SETTINGS);
  });

  it("where no folder of the PATH will do, says at step 3 that the command goes in ~/.local/bin with one line in ~/.zprofile, shown in full; Cancel writes neither", async () => {
    const trial = path.join(projects, "first-try");
    fs.mkdirSync(trial);
    await answerFolder(trial);
    await shell.locator("#empty-new").click();
    await shell.locator("#choose-folder").click();
    await shell.locator("#folder-shown", { hasText: "~/projects/first-try" }).waitFor();
    await shell.locator("#flow-next").click();
    await shell.locator("#flow-next").click();
    await shell.locator("[data-preview='launcher'][data-how='line']").waitFor();
    expect(await shell.locator("[data-preview='launcher'] [data-command-title]").textContent()).toBe("The pinboard command, in ~/.local/bin, and one line added to ~/.zprofile so that terminals find it");
    expect(await shell.locator("#install-launcher").isChecked()).toBe(true);
    const block = (await shell.locator("[data-preview='launcher'] [data-command-line] pre").textContent()) ?? "";
    expect(block.split("\n")).toEqual(["# pinboard:start", expect.stringContaining("Added by Pinboard Desktop"), 'export PATH="$HOME/.local/bin:$PATH"', "# pinboard:end"]);
    expect(await shell.locator("[data-preview='launcher'] [data-command-line] .pd-file").textContent()).toBe("~/.zprofile");
    await shell.locator("#flow-cancel").click();
    await shell.locator(".pd-title", { hasText: "Start with a workspace" }).waitFor();
    expect(fs.readdirSync(trial)).toEqual([]);
    expect(fs.existsSync(path.join(home, ".local"))).toBe(false);
    expect(fs.readFileSync(zprofile(), "utf8")).toBe(MY_SETTINGS);
    expect(await driven.workspaces()).toEqual([]);
  });

  it("makes a workspace in an empty folder with two agents: the board, the participants, each agent's note, the pinboard command, and the first messages", async () => {
    myApp = path.join(projects, "my-app");
    fs.mkdirSync(myApp);
    await answerFolder(myApp);
    await shell.locator("#empty-new").click();
    await shell.locator(".pd-title", { hasText: "New workspace" }).waitFor();
    await driven.picture("02-new-step-1-empty");
    await readScreen("New workspace, step 1");
    await shell.locator("#choose-folder").click();
    await shell.locator("#folder-shown", { hasText: "~/projects/my-app" }).waitFor();
    expect(await shell.locator("#workspace-name").inputValue()).toBe("my-app");
    expect(await shell.locator("#project-name").inputValue()).toBe("my-app");
    await driven.picture("03-new-step-1-name-and-folder");
    await shell.locator("#flow-next").click();
    await shell.locator(".pd-title", { hasText: "Which agents take part?" }).waitFor();
    // No codelead command on this computer: CodeLead is not offered.
    expect(await shell.locator(".pd-choice .pd-choice-name").allTextContents()).toEqual(["Claude Codeclaude", "Codexcodex", "OpenClawopenclaw"]);
    await readScreen("New workspace, step 2: the agents");
    await shell.locator("#agent-claude").check();
    await shell.locator("#agent-codex").check();
    await driven.picture("04-new-step-2-agents");
    await shell.locator("#flow-next").click();
    await shell.locator(".pd-title", { hasText: "What will be written" }).waitFor();
    await shell.locator("[data-preview='board']").waitFor();
    expect(await shell.locator("[data-preview='board'] .pd-file").textContent()).toBe("~/projects/my-app/docs/pinboard");
    await readScreen("New workspace, step 3: what will be written");
    expect(await shell.locator("[data-preview='block'][data-agent='claude'] .pd-file").textContent()).toBe("~/projects/my-app/CLAUDE.md");
    expect(await shell.locator("[data-preview='block'][data-agent='codex'] .pd-file").textContent()).toBe("~/projects/my-app/AGENTS.md");
    const claudeBlock = blockText({ id: "claude", workspace: "my-app", project: "my-app", holdsBoard: true, boardFolder: "docs/pinboard" });
    expect(await shell.locator("[data-preview='block'][data-agent='claude'] pre").textContent()).toBe(claudeBlock);
    expect(await shell.locator("[data-preview='launcher'] [data-command-title]").textContent()).toBe("The pinboard command, in ~/.local/bin, and one line added to ~/.zprofile so that terminals find it");
    expect(await shell.locator("[data-preview='launcher'] [data-command-line] .pd-tag").textContent()).toBe("added at the end");
    const block = (await shell.locator("[data-preview='launcher'] [data-command-line] pre").textContent()) ?? "";
    expect(fs.readdirSync(myApp)).toEqual([]);
    await driven.picture("05-new-step-3-what-will-be-written");
    await shell.locator("[data-preview='launcher']").evaluate((element) => element.scrollIntoView({ block: "center" }));
    await driven.picture("command-2-step-3-line-added");
    await shell.locator("#flow-next").click();
    await shell.locator(".pd-title", { hasText: "Send each agent its first message" }).waitFor({ timeout: 10_000 });

    const dir = path.join(myApp, "docs", "pinboard");
    expect(fs.readdirSync(myApp).sort()).toEqual(["AGENTS.md", "CLAUDE.md", "docs"]);
    expect(fs.readdirSync(path.join(myApp, "docs"))).toEqual(["pinboard"]);
    expect(fs.readdirSync(dir).sort()).toEqual([".gitignore", "AGENTS.md", "board.json", "cursors", "events.jsonl", "items"]);
    const config = JSON.parse(fs.readFileSync(path.join(dir, "board.json"), "utf8")) as { name: string; participants: unknown[] };
    expect(config.name).toBe("my-app");
    expect(config.participants).toEqual([
      { id: "robin", kind: "person", name: "Robin" },
      { id: "claude", kind: "agent", name: "Claude Code" },
      { id: "codex", kind: "agent", name: "Codex" }
    ]);
    // The board's guide names the command the app installs.
    expect(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toContain("pinboard check --as <you>");
    expect(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8")).not.toMatch(/codelead/i);
    expect(fs.readFileSync(path.join(myApp, "CLAUDE.md"), "utf8")).toBe(`${claudeBlock}\n`);
    expect(fs.readFileSync(path.join(myApp, "AGENTS.md"), "utf8")).toBe(`${blockText({ id: "codex", workspace: "my-app", project: "my-app", holdsBoard: true, boardFolder: "docs/pinboard" })}\n`);
    expect(claudeBlock).not.toContain(base);
    expect(fs.readFileSync(launcher(), "utf8")).toContain("# pinboard-desktop-launcher");
    expect((await store("my-app")).projects).toEqual([{ name: "my-app", folder: myApp, createdFiles: ["CLAUDE.md", "AGENTS.md"] }]);
    // The line, after the person's own text, which is as it was; the app's launcher that was in ~/bin is gone (it keeps one).
    expect(fs.readFileSync(zprofile(), "utf8")).toBe(`${MY_SETTINGS}\n${block}\n`);
    expect(fs.existsSync(path.join(home, "bin", "pinboard"))).toBe(false);

    expect(await shell.locator(".pd-message").count()).toBe(2);
    expect(await shell.locator(".pd-message[data-agent='claude'] .pd-message-text").textContent()).toBe("Read docs/pinboard/AGENTS.md and check the board as claude: run `pinboard check --as claude`.");
    await readScreen("New workspace, step 4: the first messages");
    // No step for the person: only what stays true for terminals opened before.
    expect(await shell.locator("[data-command-note]").textContent()).toContain("Terminals you open from now on find pinboard; in a terminal that is already open, open a new one.");
    expect(await shell.locator("[data-command-note]").textContent()).toContain("The same for an agent");
    expect(await shell.locator("[data-path-advice]").count()).toBe(0);
    await shell.locator("#first-copy-0").click();
    expect((await driven.recorded()).copied).toContain("Read docs/pinboard/AGENTS.md and check the board as claude: run `pinboard check --as claude`.");
    await driven.picture("06-new-step-4-first-messages");
    await driven.picture("command-2-step-4-line-added");

    await shell.locator("#flow-next").click();
    await until(() => driven.boardVisible(), (visible) => visible, "the new board beside the list");
    const board = await driven.board();
    await until(() => board.title(), (title) => title === "Pinboard · my-app", "the new board's page");
    await board.locator(".topbar").waitFor();
    await readScreen("the new board's page", board);
    await shell.locator(".pd-row[aria-current='true'] .pd-row-name", { hasText: "my-app" }).waitFor();
  });

  it("installs a pinboard command that runs with the app's runtime and finds the board from the project", () => {
    const help = runPinboard(myApp, ["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("where [options]");
    const where = runPinboard(path.join(myApp, "docs"), ["where"]);
    expect(fs.realpathSync(where.stdout.trim())).toBe(fs.realpathSync(path.join(myApp, "docs", "pinboard")));
    const check = runPinboard(myApp, ["check", "--as", "robin"]);
    expect(check.status).toBe(0);
    expect(check.stdout).toContain("robin:");
  });

  it("does not write anything when New workspace is cancelled at what will be written", async () => {
    const quiet = path.join(projects, "quiet");
    fs.mkdirSync(quiet);
    const before = await driven.workspaces();
    await answerFolder(quiet);
    await shell.locator("#new-workspace").click();
    await shell.locator("#choose-folder").click();
    await shell.locator("#folder-shown", { hasText: "~/projects/quiet" }).waitFor();
    await shell.locator("#flow-next").click();
    await shell.locator("#agent-claude").check();
    await shell.locator("#flow-next").click();
    await shell.locator("[data-preview='block']").waitFor();
    await shell.locator("#flow-cancel").click();
    await until(() => driven.boardVisible(), (visible) => visible, "the board shown again");
    expect(fs.readdirSync(quiet)).toEqual([]);
    expect(await driven.workspaces()).toEqual(before);
    expect(fs.existsSync(path.join(home, ".local", "bin", "pinboard"))).toBe(true);
  });

  it("adds a folder that already has a board as a workspace as it is, writing nothing in it", async () => {
    website = makeBoard(projects, "website", "website", { folder: "docs/pinboard" });
    createCards(website.ctx, "robin", [{ type: "decision", title: "Pick the hosting", column: "pinned", fields: { ask: "Static hosting or a server? I recommend static." } }], { tagCreator: false });
    createCards(website.ctx, "claude", [{ type: "question", title: "Which fonts?", description: "@robin which fonts should the pages use?", tags: ["repo:website"] }], { tagCreator: false });
    createCards(website.ctx, "claude", [{ type: "question", title: "Dark mode first?", description: "@robin should the first release have dark mode?", tags: ["repo:website"] }], { tagCreator: false });
    createCards(website.ctx, "robin", [{ type: "task", title: "Write the landing page", tags: ["repo:website"] }], { tagCreator: false });
    const before = snapshot(website.root);
    await answerFolder(website.root);
    await shell.locator("#new-workspace").click();
    await shell.locator("#choose-folder").click();
    await shell.locator("#existing-board", { hasText: "This folder already has a board, website; it will be added as it is." }).waitFor();
    await driven.picture("07-add-existing-board");
    await shell.locator("#flow-next", { hasText: "Add the workspace" }).click();
    await until(() => driven.shownBoard(), (shown) => shown?.name === "website", "the added workspace open");
    expect(snapshot(website.root)).toEqual(before);
    expect((await store("website")).projects).toEqual([{ name: "website", folder: website.root }]);
    // The workspace that is not open shows what waits there, read without a server: nothing, in my-app.
    await shell.locator(".pd-row[data-workspace='my-app'] .pd-quiet", { hasText: "Nothing waits" }).waitFor({ timeout: 10_000 });
    await shell.locator(".pd-row[data-workspace='website'] .pd-count-you", { hasText: "2 for you" }).waitFor({ timeout: 10_000 });
  });

  it("adds a second project to a workspace: its folder in the app's list, the agents' note in its own files, and the board found from it", async () => {
    websiteApi = path.join(projects, "website-api");
    fs.mkdirSync(websiteApi);
    fs.writeFileSync(path.join(websiteApi, "CLAUDE.md"), "# website-api\n\nRun the tests before every commit.\n");
    await shell.locator(".pd-row[data-workspace='website'] .pd-row-more").click();
    await shell.locator("#manage .pd-title", { hasText: "website" }).waitFor();
    await answerFolder(websiteApi);
    await shell.locator("#add-project").click();
    await shell.locator("#project-folder-shown", { hasText: "~/projects/website-api" }).waitFor();
    expect(await shell.locator("#new-project-name").inputValue()).toBe("website-api");
    await shell.locator("[data-preview='block'][data-agent='claude']").waitFor();
    expect(await shell.locator("[data-preview='block'][data-agent='claude'] .pd-tag").textContent()).toBe("added at the end");
    await driven.picture("08-add-project");
    await shell.locator("#sub-apply").click();
    await shell.locator(".pd-message[data-agent='claude'][data-project='website-api']").waitFor();
    expect(await shell.locator(".pd-message .pd-message-text").first().textContent()).toBe("Run `pinboard where`, read the AGENTS.md in the folder it prints, and check the board as claude: run `pinboard check --as claude`.");
    const note = blockText({ id: "claude", workspace: "website", project: "website-api", holdsBoard: false });
    expect(fs.readFileSync(path.join(websiteApi, "CLAUDE.md"), "utf8")).toBe(`# website-api\n\nRun the tests before every commit.\n\n${note}\n`);
    expect(note).not.toContain(base);
    expect((await store("website")).projects).toEqual([
      { name: "website", folder: website.root },
      { name: "website-api", folder: websiteApi }
    ]);
    // Nothing of this computer went into the board's files.
    expect(fs.readFileSync(path.join(website.dir, "board.json"), "utf8")).not.toContain(base);
    expect(fs.realpathSync(runPinboard(websiteApi, ["where"]).stdout.trim())).toBe(fs.realpathSync(website.dir));
    expect(runPinboard(websiteApi, ["list", "--json"]).status).toBe(0);
    await shell.locator("#sub-cancel").click();
    await shell.locator("[data-project='website-api'] .pd-project-name").waitFor();
    expect(await shell.locator("#manage").textContent()).toContain("~/projects/website/docs/pinboard");
    await driven.picture("09-manage-workspace");
    await readScreen("Manage");
    await shell.locator("#add-agent").click();
    await shell.locator("label.pd-choice[data-agent]").first().waitFor();
    await readScreen("Manage, Add an agent");
    // Codex and OpenClaw: Claude Code is on the board already, and CodeLead is not on this computer.
    expect(await shell.locator("label.pd-choice[data-agent]").evaluateAll((labels) => labels.map((label) => label.getAttribute("data-agent")))).toEqual(["codex", "openclaw"]);
    await shell.locator("#sub-cancel").click();
    await shell.locator("[data-project='website-api'] .pd-project-name").waitFor();
  });

  it("removes an agent from a workspace: only its note goes, and its participant when nothing on the board names it", async () => {
    await shell.locator("#manage-back").click();
    await shell.locator(".pd-row[data-workspace='my-app'] .pd-row-open").click();
    await until(() => driven.shownBoard(), (shown) => shown?.name === "my-app", "my-app open");
    fs.writeFileSync(path.join(myApp, "CLAUDE.md"), `# My notes\n\nKeep the tests green.\n\n${fs.readFileSync(path.join(myApp, "CLAUDE.md"), "utf8")}`);
    const codexNote = fs.readFileSync(path.join(myApp, "AGENTS.md"), "utf8");
    await shell.locator(".pd-row[data-workspace='my-app'] .pd-row-more").click();
    await shell.locator("#remove-agent-claude").click();
    await shell.locator("[data-preview='block-remove'][data-agent='claude']").waitFor();
    expect(await shell.locator("[data-preview='block-remove'][data-agent='claude'] p").textContent()).toBe("The note is removed. The rest of the file stays as it is.");
    expect(await shell.locator("[data-preview='participant-remove'] p").textContent()).toBe("Claude Code (claude) leaves the board.");
    await driven.picture("10-remove-agent");
    await shell.locator("#sub-apply").click();
    await shell.locator("#sub-cancel", { hasText: "Done" }).waitFor();
    expect(fs.readFileSync(path.join(myApp, "CLAUDE.md"), "utf8")).toBe("# My notes\n\nKeep the tests green.\n");
    expect(fs.readFileSync(path.join(myApp, "AGENTS.md"), "utf8")).toBe(codexNote);
    const participants = (JSON.parse(fs.readFileSync(path.join(myApp, "docs", "pinboard", "board.json"), "utf8")) as { participants: Array<{ id: string }> }).participants.map((entry) => entry.id);
    expect(participants).toEqual(["robin", "codex"]);
    await shell.locator("#sub-cancel").click();
  });

  it("shows the list of workspaces with a board open, light and dark, and a step in dark", async () => {
    await shell.locator("#manage-back").click();
    await shell.locator(".pd-row[data-workspace='website'] .pd-row-open").click();
    await until(() => driven.shownBoard(), (shown) => shown?.name === "website", "website open");
    const board = await driven.board();
    await board.locator(".tile-title", { hasText: "Which fonts?" }).waitFor({ timeout: 10_000 });
    await shell.locator(".pd-row[data-workspace='website'] .pd-count-decide", { hasText: "1 to decide" }).waitFor({ timeout: 10_000 });
    await driven.picture("11-list-with-a-board");
    // The system's dark mode, as both pages read it (Playwright's own emulation is light unless told).
    await app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = "dark";
    });
    for (const target of [shell, board]) await target.emulateMedia({ colorScheme: "dark" });
    await new Promise((resolve) => setTimeout(resolve, 600));
    await driven.picture("12-list-with-a-board-dark");
    await shell.locator(".pd-row[data-workspace='website'] .pd-row-more").click();
    await shell.locator("[data-project='website-api']").waitFor();
    await driven.picture("13-manage-workspace-dark");
    await shell.locator("#manage-back").click();
    await answerFolder(path.join(projects, "quiet"));
    await shell.locator("#new-workspace").click();
    await shell.locator("#choose-folder").click();
    await shell.locator("#folder-shown", { hasText: "~/projects/quiet" }).waitFor();
    await shell.locator("#flow-next").click();
    await shell.locator("#agent-claude").check();
    await shell.locator("#agent-openclaw").check();
    await shell.locator("#flow-next").click();
    await shell.locator("[data-preview='block']").waitFor();
    await driven.picture("14-new-step-3-dark");
    await shell.locator("#flow-cancel").click();
    await app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = "system";
    });
    for (const target of [shell, board]) await target.emulateMedia({ colorScheme: "light" });
    expect(fs.readdirSync(path.join(projects, "quiet"))).toEqual([]);
  });

  it("hides the list to nothing and brings it back; the board then fills the window under the strip", async () => {
    await shell.locator("#hide-list").click();
    await until(() => driven.hook<{ bounds: { x: number; y: number } }>("boardShown"), (shown) => shown.bounds.x === 0 && shown.bounds.y === 40, "the board under the strip");
    await driven.picture("15-list-hidden");
    await shell.locator("#show-list").click();
    await until(() => driven.hook<{ bounds: { x: number } }>("boardShown"), (shown) => shown.bounds.x === 260, "the board beside the list again");
  });

  it("says, in the list and beside it, when a workspace cannot be read, and opens it again once it can", async () => {
    const boardJson = path.join(myApp, "docs", "pinboard", "board.json");
    const good = fs.readFileSync(boardJson, "utf8");
    fs.writeFileSync(boardJson, "{ broken");
    // Showing the list reads the counts of the workspaces that are not open again.
    await shell.locator("#hide-list").click();
    await shell.locator("#show-list").click();
    await shell.locator(".pd-row[data-workspace='my-app'] .pd-trouble", { hasText: "Cannot be read" }).waitFor({ timeout: 10_000 });
    await shell.locator(".pd-row[data-workspace='my-app'] .pd-row-open").click();
    await shell.locator(".pd-title", { hasText: "my-app cannot be opened" }).waitFor();
    await shell.locator(".pd-row[data-workspace='my-app'][aria-current='true']").waitFor();
    expect(await driven.boardVisible()).toBe(false);
    await driven.picture("16-cannot-be-read");
    fs.writeFileSync(boardJson, good);
    await shell.getByRole("button", { name: "Try again" }).click();
    await until(() => driven.shownBoard(), (shown) => shown?.name === "my-app", "my-app open again");
    await until(() => driven.boardVisible(), (visible) => visible, "my-app's board shown");
  });

  it("stays usable at 900 × 600", async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(900, 600));
    await until(() => driven.hook<{ bounds: { width: number; height: number } }>("boardShown"), (shown) => shown.bounds.width === 640 && shown.bounds.height === 600, "the board beside the list in a small window");
    await driven.picture("17-small-window");
    await answerFolder(path.join(projects, "quiet"));
    await shell.locator("#new-workspace").click();
    await shell.locator("#choose-folder").click();
    await shell.locator("#folder-shown", { hasText: "~/projects/quiet" }).waitFor();
    await shell.locator("#flow-next").click();
    await shell.locator("#agent-codex").check();
    await shell.locator("#flow-next").click();
    await shell.locator("[data-preview='block']").waitFor();
    expect(await shell.locator("#flow-next").isVisible()).toBe(true);
    await driven.picture("18-small-window-what-will-be-written");
    await shell.locator("#flow-cancel").click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
    expect(fs.readdirSync(path.join(projects, "quiet"))).toEqual([]);
  });

  it("adds a folder whose board was made before, in docs/codelead/board, with CodeLead on it: as it is, writing nothing; Manage shows CodeLead with its command, and the notes name that folder", async () => {
    const shop = makeBoard(projects, "old-shop", "old-shop", { participants: [...PEOPLE, { id: "codelead", kind: "agent" as const, name: "CodeLead" }], command: "codelead board" });
    fs.writeFileSync(path.join(shop.root, "CLAUDE.md"), `${blockText({ id: "claude", workspace: "old-shop", project: "old-shop", holdsBoard: true, boardFolder: "docs/codelead/board", codeleadGuide: true })}\n`);
    const before = snapshot(shop.root);
    await answerFolder(shop.root);
    await shell.locator("#new-workspace").click();
    await shell.locator("#choose-folder").click();
    await shell.locator("#existing-board", { hasText: "This folder already has a board, old-shop; it will be added as it is." }).waitFor();
    await shell.locator("#flow-next", { hasText: "Add the workspace" }).click();
    await until(() => driven.shownBoard(), (shown) => shown?.name === "old-shop", "the earlier board open");
    expect((await store("old-shop")).dir).toBe(shop.dir);
    // The board's page offers CodeLead's queue: CodeLead takes part in this board.
    const board = await driven.board();
    await board.getByRole("button", { name: "For CodeLead", exact: true }).waitFor({ timeout: 10_000 });
    await shell.locator(".pd-row[data-workspace='old-shop'] .pd-row-more").click();
    await shell.locator("#manage .pd-title", { hasText: "old-shop" }).waitFor();
    expect(await shell.locator("#manage").textContent()).toContain("~/projects/old-shop/docs/codelead/board");
    // CodeLead keeps everything it had: its row, its line, and the command it runs.
    expect(await shell.locator(".pd-agent-here[data-agent='codelead'] .pd-agent-here-head").textContent()).toContain("CodeLeadReads the board by itself.");
    expect(await shell.locator(".pd-agent-here[data-agent='codelead'] .pd-message-text").textContent()).toBe("codelead board check --as codelead");
    // The note that is there reads the same as the app would write it now: the board's folder where it is.
    expect(await shell.locator(".pd-agent-here[data-agent='claude'] .pd-agent-here-head").textContent()).toContain("The note is in CLAUDE.md.");
    expect(await shell.locator(".pd-agent-here[data-agent='claude'] .pd-message-text").textContent()).toBe("Read docs/codelead/board/AGENTS.md and check the board as claude: run `pinboard check --as claude`.");
    // Add an agent offers neither CodeLead (it is on the board already) nor anything new of it.
    await shell.locator("#add-agent").click();
    await shell.locator("label.pd-choice[data-agent]").first().waitFor();
    expect(await shell.locator("label.pd-choice[data-agent]").evaluateAll((labels) => labels.map((label) => label.getAttribute("data-agent")))).toEqual(["codex", "openclaw"]);
    await shell.locator("#sub-cancel").click();
    await shell.locator("#manage-back").click();
    expect(snapshot(shop.root)).toEqual(before);
    expect(fs.existsSync(path.join(shop.root, "docs", "pinboard"))).toBe(false);
    // The pinboard command finds it from the project, where it is.
    expect(fs.realpathSync(runPinboard(shop.root, ["where"]).stdout.trim())).toBe(fs.realpathSync(shop.dir));
  });

  it("removes a workspace from the list and keeps every file", async () => {
    const before = snapshot(myApp);
    await shell.locator(".pd-row[data-workspace='my-app'] .pd-row-more").click();
    await shell.locator("#forget").click();
    await shell.locator(".pd-title", { hasText: "Remove my-app from the list" }).waitFor();
    expect(await shell.locator("#manage-step .pd-lead").textContent()).toContain("The board and every file of its projects stay as they are");
    await shell.locator("#sub-apply").click();
    await until(() => driven.workspaces(), (list) => !list.some((entry) => entry.name === "my-app"), "my-app off the list");
    expect(snapshot(myApp)).toEqual(before);
    await shell.locator(".pd-row[data-workspace='my-app']").waitFor({ state: "detached" });
    // Outside every workspace now, the pinboard command is the package's own: it finds the board of the repository it is in.
    expect(fs.realpathSync(runPinboard(myApp, ["where"]).stdout.trim())).toBe(fs.realpathSync(path.join(myApp, "docs", "pinboard")));
  });

  it("shows the truth on File → The pinboard Command…: where it is, the line it added and in which file, the repair; Remove the line, Repair, Remove the command each do what they say", async () => {
    await driven.menu("File", "The pinboard Command…");
    await shell.locator("#command [data-command-where='installed']").waitFor();
    expect(await shell.locator("[data-command-where]").textContent()).toBe("Installed, in ~/.local/bin/pinboard.");
    expect(await shell.locator("[data-command-found]").getAttribute("data-command-found")).toBe("line");
    expect(await shell.locator("[data-command-found]").textContent()).toBe("Terminals you open find it, through the line Pinboard added to ~/.zprofile.");
    expect(await shell.locator("[data-command-repaired]").textContent()).toMatch(/^Repaired on \d{4}-\d{2}-\d{2}: the app had moved\.$/);
    expect(await shell.locator("[data-command-line='~/.zprofile'] pre").textContent()).toContain('export PATH="$HOME/.local/bin:$PATH"');
    expect(await shell.locator("[data-command-line='~/.zprofile'] .pd-small").textContent()).toBe("Remove the line takes these lines out of ~/.zprofile, and nothing else. Terminals you open afterwards no longer find pinboard in ~/.local/bin.");
    expect(await shell.locator("#command .pd-danger-zone p").textContent()).toBe("Deletes ~/.local/bin/pinboard, and the line Pinboard added to ~/.zprofile. Nothing else is touched. Your agents cannot reach the board with pinboard until you install it again.");
    expect(await shell.locator("#command-install").count()).toBe(0);
    await driven.picture("command-2-screen-line-added");
    await readScreen("File, The pinboard Command");

    await shell.locator("#command-remove-line").click();
    await shell.locator("[data-command-found='no']").waitFor();
    expect(fs.readFileSync(zprofile(), "utf8")).toBe(MY_SETTINGS);
    expect(fs.existsSync(launcher())).toBe(true);
    expect(await shell.locator("[data-command-found]").textContent()).toBe("Terminals do not find it: ~/.local/bin is not on your PATH. Repair puts it in ~/.local/bin, and adds one line to ~/.zprofile so that terminals find it.");
    expect(await shell.locator("#command-install").textContent()).toBe("Repair");

    await shell.locator("#command-install").click();
    await shell.locator("[data-command-found='line']").waitFor();
    expect(fs.readFileSync(zprofile(), "utf8")).toContain(`${MY_SETTINGS}\n# pinboard:start\n`);
    expect(await shell.locator("#command [data-command-note]").textContent()).toContain("Terminals you open from now on find pinboard; in a terminal that is already open, open a new one.");

    await shell.locator("#command-remove").click();
    await shell.locator("[data-command-where='missing']").waitFor();
    expect(fs.existsSync(launcher())).toBe(false);
    expect(fs.readFileSync(zprofile(), "utf8")).toBe(MY_SETTINGS);
    expect(await shell.locator("[data-command-where]").textContent()).toBe("Not installed. Install puts it in ~/.local/bin, and adds one line to ~/.zprofile so that terminals find it.");
    expect(await shell.locator("#command-install").textContent()).toBe("Install the pinboard command");
    await shell.locator("#command-close").click();
  });

  it("names CodeLead on none of the screens a newcomer reads, on a computer without the codelead command", () => {
    expect(newcomerTexts.map((entry) => entry.screen)).toEqual([
      "the empty list",
      "New workspace, step 1",
      "New workspace, step 2: the agents",
      "New workspace, step 3: what will be written",
      "New workspace, step 4: the first messages",
      "the new board's page",
      "Manage",
      "Manage, Add an agent",
      "File, The pinboard Command"
    ]);
    for (const { screen, text } of newcomerTexts) {
      expect(text.length, screen).toBeGreaterThan(40);
      expect(text, screen).not.toMatch(/codelead/i);
    }
  });
});

describe("the pinboard command on a machine where a folder of the PATH will do", () => {
  let base = "";
  let userData = "";
  let home = "";
  let projects = "";
  let tools = "";
  let app: ElectronApplication;
  let driven: Driven;
  let shell: Page;

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-command-"));
    userData = path.join(base, "user-data");
    home = path.join(base, "home");
    projects = path.join(home, "projects");
    tools = path.join(home, "tools", "bin");
    const brew = path.join(base, "opt", "homebrew", "bin");
    for (const dir of [projects, path.join(home, "bin"), tools, brew]) fs.mkdirSync(dir, { recursive: true });
    // A computer that has the codelead command, in the person's tools folder: a stand-in the app only looks for, and never runs.
    fs.writeFileSync(path.join(tools, "codelead"), "#!/bin/sh\n# A stand-in for the codelead command, for a test.\nexit 0\n", { mode: 0o755 });
    // The PATH: a tools folder of the person's (not a place for the command), ~/bin, and a stand-in for /opt/homebrew/bin.
    const env = environment(userData, home, { PINBOARD_DESKTOP_PATH: [tools, path.join(home, "bin"), brew].join(path.delimiter), PINBOARD_DESKTOP_COMMAND_FOLDERS: brew });
    app = await launchApp({ args: [appFolder], env }, (started) => new Driven(started).shell());
    driven = new Driven(app);
    shell = await driven.shell();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
  }, 120_000);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });

  it("puts the command in ~/bin, a folder the terminal already searches, said at step 3; no settings file is written and step 4 has no extra step", async () => {
    const demo = path.join(projects, "demo");
    fs.mkdirSync(demo);
    await driven.hook("answerFolder", demo);
    await shell.locator("#empty-new").click();
    await shell.locator("#choose-folder").click();
    await shell.locator("#folder-shown", { hasText: "~/projects/demo" }).waitFor();
    await shell.locator("#flow-next").click();
    // The codelead command is on this computer's PATH: CodeLead is offered, after Codex, as before.
    await shell.locator(".pd-title", { hasText: "Which agents take part?" }).waitFor();
    expect(await shell.locator(".pd-choice .pd-choice-name").allTextContents()).toEqual(["Claude Codeclaude", "Codexcodex", "CodeLeadcodelead", "OpenClawopenclaw"]);
    await shell.locator("#agent-claude").check();
    await shell.locator("#agent-codelead").check();
    await shell.locator("#flow-next").click();
    await shell.locator("[data-preview='launcher'][data-how='path']").waitFor();
    expect(await shell.locator("[data-preview='board'] .pd-file").textContent()).toBe("~/projects/demo/docs/pinboard");
    expect(await shell.locator(".pd-note-plain").allTextContents()).toContain("Nothing is written for CodeLead: it reads the board by itself.");
    expect(await shell.locator("[data-preview='launcher'] [data-command-title]").textContent()).toBe("The pinboard command, in ~/bin (a folder your terminal already searches)");
    expect(await shell.locator("[data-preview='launcher'] [data-command-line]").count()).toBe(0);
    await shell.locator("[data-preview='launcher']").evaluate((element) => element.scrollIntoView({ block: "center" }));
    await driven.picture("command-1-step-3-folder-on-path");
    await shell.locator("#flow-next").click();
    await shell.locator(".pd-title", { hasText: "Send each agent its first message" }).waitFor({ timeout: 10_000 });
    expect(await shell.locator(".pd-message[data-agent='codelead'] .pd-message-text").textContent()).toBe("codelead board check --as codelead");
    expect((JSON.parse(fs.readFileSync(path.join(demo, "docs", "pinboard", "board.json"), "utf8")) as { participants: Array<{ id: string }> }).participants.map((entry) => entry.id)).toEqual(["robin", "claude", "codelead"]);
    expect(fs.readFileSync(path.join(home, "bin", "pinboard"), "utf8")).toContain("# pinboard-desktop-launcher");
    expect(fs.readdirSync(home).sort()).toEqual(["bin", "projects", "tools"]);
    expect(await shell.locator("[data-command-note]").count()).toBe(0);
    expect(await shell.locator("[data-path-advice]").count()).toBe(0);
    await driven.picture("command-1-step-4-folder-on-path");
    await shell.locator("#flow-next").click();
    await until(() => driven.boardVisible(), (visible) => visible, "the new board beside the list");
  });

  it("shows on the command's screen that terminals find it in ~/bin, then a pinboard of another program earlier on the PATH, plainly; Remove the command removes only its file", async () => {
    await driven.menu("File", "The pinboard Command…");
    await shell.locator("#command [data-command-where='installed']").waitFor();
    expect(await shell.locator("[data-command-where]").textContent()).toBe("Installed, in ~/bin/pinboard.");
    expect(await shell.locator("[data-command-found='path']").textContent()).toBe("Terminals find it: ~/bin is a folder they already search.");
    expect(await shell.locator("[data-command-line]").count()).toBe(0);
    expect(await shell.locator("[data-command-shadow]").count()).toBe(0);
    expect(await shell.locator("#command .pd-danger-zone p").textContent()).toBe("Deletes ~/bin/pinboard. Nothing else is touched. Your agents cannot reach the board with pinboard until you install it again.");
    await driven.picture("command-1-screen-folder-on-path");
    await shell.locator("#command-close").click();

    fs.writeFileSync(path.join(tools, "pinboard"), "#!/bin/sh\necho another program\n", { mode: 0o755 });
    await driven.menu("File", "The pinboard Command…");
    await shell.locator("[data-command-shadow]").waitFor();
    expect(await shell.locator("[data-command-shadow]").textContent()).toBe("Another pinboard comes first on your PATH: ~/tools/bin/pinboard. A terminal runs that one, not Pinboard's. Rename or remove it to use Pinboard's.");
    await driven.picture("command-1-screen-another-pinboard-first");

    await shell.locator("#command-remove").click();
    await shell.locator("[data-command-where='missing']").waitFor();
    expect(fs.existsSync(path.join(home, "bin", "pinboard"))).toBe(false);
    expect(fs.readFileSync(path.join(tools, "pinboard"), "utf8")).toBe("#!/bin/sh\necho another program\n");
    expect(fs.readdirSync(home).sort()).toEqual(["bin", "projects", "tools"]);
    expect(await shell.locator("[data-command-where]").textContent()).toBe("Not installed. Install puts it in ~/bin (a folder your terminal already searches).");
    await shell.locator("#command-close").click();
  });
});

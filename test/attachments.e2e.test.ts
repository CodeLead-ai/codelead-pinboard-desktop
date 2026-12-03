import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardContext, createCards, getCard, initBoard, type BoardContext } from "@codelead/pinboard/core";
import { launchApp } from "./launchApp.js";

/**
 * Attachments in the built app (build/main.js, `npm run build`), started by Playwright's Electron
 * support in test mode (PINBOARD_DESKTOP_TEST=1) on a board of its own in a temporary folder: the
 * board page's bridge (boardPreload.ts), a file of a second project whose folder is not beside the
 * board's, a home-folder link, a drop and a paste, a copy into the board, and what the app opens or
 * only shows (recorded by the test mode instead of done). Every file is made up; the home folder is
 * the test's own.
 *
 * PINBOARD_DESKTOP_SCREENS=<folder> also saves pictures of the whole window there.
 */
const appFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCREENS = process.env.PINBOARD_DESKTOP_SCREENS ? path.resolve(appFolder, process.env.PINBOARD_DESKTOP_SCREENS) : undefined;
const PEOPLE = [
  { id: "robin", kind: "person" as const, name: "Robin" },
  { id: "claude", kind: "agent" as const, name: "Claude Code" }
];

interface Recorded {
  opened: string[];
  revealed: string[];
  openedPaths: string[];
  filesAsked: number;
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

function environment(userData: string, home: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && key !== "ELECTRON_RUN_AS_NODE") env[key] = value;
  env.PINBOARD_DESKTOP_TEST = "1";
  env.PINBOARD_DESKTOP_USER_DATA = userData;
  env.PINBOARD_DESKTOP_HOME = home;
  env.PINBOARD_DESKTOP_USER_NAME = "robin";
  // As app.e2e.test.ts gives them: a PATH of folders in the test's temporary folder that do not exist, and a shell's name only.
  env.PINBOARD_DESKTOP_PATH = [path.join(home, "..", "system", "usr", "bin"), path.join(home, "..", "system", "bin")].join(path.delimiter);
  env.PINBOARD_DESKTOP_SHELL = "/bin/zsh";
  return env;
}

/** The app as the test drives it: its two pages, and the main process's test hook. */
class Driven {
  public constructor(public readonly app: ElectronApplication) {}

  public hook<T>(name: string, ...args: unknown[]): Promise<T> {
    return this.app.evaluate((_electron, [method, rest]) => (globalThis as unknown as { __pinboardDesktop: Hook }).__pinboardDesktop[method as string]!(...(rest as unknown[])), [name, args] as const) as Promise<T>;
  }

  public recorded(): Promise<Recorded> {
    return this.hook<Recorded>("recorded");
  }

  public async shell(): Promise<Page> {
    return until(
      () => this.app.windows().find((page) => page.url().startsWith("pinboard-app://shell/")),
      (page) => page !== undefined,
      "the app's own page"
    ) as Promise<Page>;
  }

  public async board(): Promise<Page> {
    return until(
      () => this.app.windows().find((page) => page.url().startsWith("http://127.0.0.1:")),
      (page) => page !== undefined,
      "the board's page"
    ) as Promise<Page>;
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

describe("attachments in the app: the bridge, a second project, a copy, and what is opened", () => {
  let base = "";
  let userData = "";
  let home = "";
  let root = "";
  let api = "";
  let dir = "";
  let ctx: BoardContext;
  let app: ElectronApplication;
  let driven: Driven;
  let page: Page;

  const write = (file: string, text: string | Buffer = "made up\n"): string => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  const panel = () => page.getByTestId("panel");
  const tiles = () => panel().getByTestId("attachment");
  const paths = (): string[] => getCard(ctx, 1).card.attachments.map((entry) => entry.path);
  const answerFiles = (files: string[] | null): Promise<void> => driven.hook("answerFiles", files);

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-attach-"));
    userData = path.join(base, "user-data");
    // A made-up home folder: the workspace's first project in it, a second project elsewhere in it (not beside the first).
    home = path.join(base, "home");
    root = path.join(home, "projects", "my-app");
    api = path.join(home, "work", "api");
    fs.mkdirSync(path.join(root, ".git"), { recursive: true });
    write(path.join(root, "docs", "plan.md"), "# The plan\n");
    write(path.join(api, "src", "server.ts"), "export const port = 8080;\n");
    write(path.join(home, "Documents", "brief.pdf"), "%PDF-1.7\u0000 a made-up brief");
    write(path.join(home, "Documents", "notes.md"), "# Notes\n\nThe cache keeps a minute.\n");
    write(path.join(home, "Documents", "photo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]));
    write(path.join(home, "Documents", "run.sh"), "echo made up\n");
    dir = path.join(root, "docs", "codelead", "board");
    ctx = boardContext({ dir, root, home });
    initBoard(ctx, { name: "my-app", participants: PEOPLE });
    createCards(ctx, "robin", [{ type: "task", title: "Write the cache layer", description: "The plan and the brief are attached.", attachments: [{ path: "docs/plan.md" }] }], { tagCreator: false });
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(
      path.join(userData, "workspaces.json"),
      `${JSON.stringify({ schema: "pinboard.desktop.workspaces/1", workspaces: [{ dir, name: "my-app", added: "2026-12-01T10:00:00Z", projects: [{ name: "my-app", folder: root }, { name: "api", folder: api }] }] })}\n`
    );
    app = await launchApp({ args: [appFolder], env: environment(userData, home) }, (started) => new Driven(started).board());
    driven = new Driven(app);
    page = await driven.board();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
    await page.locator(".tile[data-card='1']").click();
    await panel().locator(".panel-title").waitFor();
  }, 120_000);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });

  it("attaches a file of a second project, whose folder is not beside the board's, by the file dialog: in the workspace's form, found here", async () => {
    await answerFiles([path.join(api, "src", "server.ts")]);
    await panel().getByTestId("attach-choose").click();
    await until(() => paths(), (list) => list.includes("api:src/server.ts"), "the second project's file attached");
    await tiles().filter({ hasText: "server.ts" }).getByTestId("attachment-where").filter({ hasText: "api · src/" }).waitFor();
    expect(await tiles().filter({ hasText: "server.ts" }).locator(".attachment-gone").count()).toBe(0);
    expect((await driven.recorded()).filesAsked).toBe(1);
  });

  it("links a home-folder file chosen in the dialog as <home>/…, after the Link or Copy question", async () => {
    await answerFiles([path.join(home, "Documents", "brief.pdf")]);
    await panel().getByTestId("attach-choose").click();
    await panel().getByTestId("attach-choice").waitFor();
    await driven.picture("attach-app-choice");
    await panel().getByTestId("attach-go").click();
    await until(() => paths(), (list) => list.includes("<home>/Documents/brief.pdf"), "the home-folder file linked");
    // Nothing of the computer is in the card.
    expect(fs.readFileSync(path.join(dir, getCard(ctx, 1).card.file), "utf8")).not.toContain(base);
  });

  it("attaches a dropped file by its path, as the app's preload reads it (a file of the disk, dropped on the card)", async () => {
    // A File backed by the disk, as a file manager's drag gives one: chosen into an input by Playwright, then dropped.
    await page.evaluate(() => {
      const input = document.createElement("input");
      input.type = "file";
      input.id = "test-files";
      input.style.display = "none";
      document.body.appendChild(input);
    });
    await page.setInputFiles("#test-files", path.join(home, "Documents", "photo.png"));
    await page.evaluate(() => {
      const input = document.getElementById("test-files") as HTMLInputElement;
      const data = new DataTransfer();
      for (const file of Array.from(input.files ?? [])) data.items.add(file);
      const target = document.querySelector("[data-testid='panel']")!;
      for (const kind of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }));
      input.remove();
    });
    await panel().getByTestId("attach-choice").waitFor();
    expect(await panel().getByTestId("choice-link").locator("input").isDisabled()).toBe(false);
    await panel().getByTestId("attach-go").click();
    await until(() => paths(), (list) => list.includes("<home>/Documents/photo.png"), "the dropped file linked by its path");
  });

  it("attaches a path pasted on the card", async () => {
    const script = path.join(home, "Documents", "run.sh");
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.querySelector("[data-testid='panel'] .panel-scroll")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, script);
    await panel().getByTestId("attach-choice").waitFor();
    await panel().getByTestId("attach-go").click();
    await until(() => paths(), (list) => list.includes("<home>/Documents/run.sh"), "the pasted path linked");
  });

  it("opens a document with the system's program and shows a file in its folder (recorded), and only shows a script, saying why", async () => {
    const brief = tiles().filter({ hasText: "brief.pdf" });
    await brief.getByTestId("attachment-open").click();
    await until(() => driven.recorded(), (seen) => seen.openedPaths.includes(path.join(home, "Documents", "brief.pdf")), "the document opened");
    await brief.getByTestId("attachment-reveal").click();
    await until(() => driven.recorded(), (seen) => seen.revealed.includes(path.join(home, "Documents", "brief.pdf")), "the document shown in its folder");
    await tiles().filter({ hasText: "run.sh" }).getByTestId("attachment-open").click();
    await page.getByText("run.sh is a program or a script: Pinboard does not open those, so it shows it in its folder.").waitFor();
    const seen = await driven.recorded();
    expect(seen.revealed).toContain(path.join(home, "Documents", "run.sh"));
    expect(seen.openedPaths).not.toContain(path.join(home, "Documents", "run.sh"));
    await panel().getByTestId("panel-attachments").scrollIntoViewIfNeeded();
    await brief.hover();
    await driven.picture("attach-app-card-actions");
  });

  it("refuses to open or show anything that is not an attachment of a card of the open board, whatever the page sends", async () => {
    const before = await driven.recorded();
    const asks = await page.evaluate(async (machinePath) => {
      const host = (globalThis as unknown as { pinboardHost: Record<string, (ref: unknown) => Promise<unknown>> }).pinboardHost;
      return Promise.all([
        host.openFile!({ card: "1", attachment: "/etc/hosts" }),
        host.openFile!({ card: "1", attachment: machinePath }),
        host.showInFolder!({ card: "1", attachment: machinePath }),
        host.openFile!({ card: "1", attachment: "<home>/Documents/brief.pdf", index: 0 }),
        host.openFile!({ card: "99", attachment: "docs/plan.md" }),
        host.openFile!({ card: "1", attachment: "<home>/../../etc/hosts" }),
        host.openFile!("/etc/hosts")
      ]);
    }, path.join(home, "Documents", "brief.pdf"));
    for (const answer of asks) expect(answer).toEqual({ done: false, words: "That is not an attachment of a card on this board." });
    const after = await driven.recorded();
    expect(after.openedPaths).toEqual(before.openedPaths);
    expect(after.revealed).toEqual(before.revealed);
    expect(after.opened).toEqual(before.opened);
    // The app's own page has no way to them: its bridge is the app's three functions.
    const shell = await driven.shell();
    expect(await shell.evaluate(() => typeof (globalThis as Record<string, unknown>).pinboardHost)).toBe("undefined");
  });

  it("copies a made-up home file into the board: the file in the board's attachments folder, the tile 'in the board'; removing it removes the file", async () => {
    await answerFiles([path.join(home, "Documents", "notes.md")]);
    await panel().getByTestId("attach-choose").click();
    await panel().getByTestId("attach-choice").waitFor();
    await panel().getByTestId("choice-copy").click();
    await panel().getByTestId("attach-go").click();
    const stored = "docs/codelead/board/attachments/0001/notes.md";
    await until(() => paths(), (list) => list.includes(stored), "the copy attached");
    const copy = path.join(dir, "attachments", "0001", "notes.md");
    expect(fs.readFileSync(copy, "utf8")).toBe("# Notes\n\nThe cache keeps a minute.\n");
    const tile = tiles().filter({ hasText: "notes.md" });
    await tile.getByTestId("attachment-where").filter({ hasText: "in the board" }).waitFor();
    await panel().getByTestId("panel-attachments").scrollIntoViewIfNeeded();
    await driven.picture("attach-app-copy");
    // Opened from the board's own folder, as text: the editor.
    await tile.getByTestId("attachment-open").click();
    await until(() => driven.recorded(), (seen) => seen.opened.some((url) => url.endsWith("/attachments/0001/notes.md")), "the copy opened in the editor");
    await tile.getByTestId("attachment-remove").click();
    await until(() => fs.existsSync(copy), (present) => !present, "the copy's file removed");
    expect(paths()).not.toContain(stored);
    expect(fs.existsSync(path.join(dir, "attachments"))).toBe(false);
  });
});

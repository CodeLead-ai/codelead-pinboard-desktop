import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardContext, createCard, initBoard } from "@codelead/pinboard/core";
import { installLauncher, isOurs, LauncherRefusal, launcherPlace, launcherState, launcherText, LAUNCHER_MARKER, onPath, pathAdvice } from "../src/launcher.js";

const appFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronPath = createRequire(import.meta.url)("electron") as string;

describe("the launcher's text and place", () => {
  const target = { runtime: "/apps/Pinboard.app/Contents/MacOS/Pinboard", cli: "/apps/Pinboard.app/Contents/Resources/pinboard-cli/cli.js", workspaces: "/data/it's here/workspaces.json" };

  it("is a shell script in ~/.local/bin on macOS and Linux, that runs the bundled command with the app's runtime as Node", () => {
    expect(launcherPlace("darwin", "/home/robin")).toEqual({ dir: "/home/robin/.local/bin", file: "/home/robin/.local/bin/pinboard" });
    const text = launcherText(target, "darwin");
    expect(text.split("\n")[0]).toBe("#!/bin/sh");
    expect(text).toContain(`# ${LAUNCHER_MARKER}`);
    expect(text).toContain(`PINBOARD_DESKTOP_WORKSPACES='/data/it'\\''s here/workspaces.json' ELECTRON_RUN_AS_NODE=1 exec '${target.runtime}' '${target.cli}' "$@"`);
    expect(isOurs(text)).toBe(true);
  });

  it("is a .cmd under the local app data on Windows", () => {
    expect(launcherPlace("win32", "D:\\robin", "D:\\robin\\AppData\\Local").file).toBe(path.join("D:\\robin\\AppData\\Local", "Pinboard", "bin", "pinboard.cmd"));
    const text = launcherText({ runtime: "C:\\Apps\\Pinboard\\Pinboard.exe", cli: "C:\\Apps\\Pinboard\\resources\\pinboard-cli\\cli.js", workspaces: "C:\\Data\\100%\\workspaces.json" }, "win32");
    expect(text.split("\r\n")).toEqual([
      "@echo off",
      `rem ${LAUNCHER_MARKER}`,
      "rem Written by Pinboard Desktop: the board's command, run by the app's own runtime. The app may write this file again.",
      "setlocal",
      'set "ELECTRON_RUN_AS_NODE=1"',
      'set "PINBOARD_DESKTOP_WORKSPACES=C:\\Data\\100%%\\workspaces.json"',
      '"C:\\Apps\\Pinboard\\Pinboard.exe" "C:\\Apps\\Pinboard\\resources\\pinboard-cli\\cli.js" %*',
      ""
    ]);
    expect(isOurs(text)).toBe(true);
    expect(isOurs("#!/bin/sh\nexec node pinboard.js\n")).toBe(false);
  });

  it("knows whether a folder is on the PATH, with ~ and $HOME read as the home folder", () => {
    expect(onPath("/home/robin/.local/bin", "/usr/bin:~/.local/bin", "linux", "/home/robin")).toBe(true);
    expect(onPath("/home/robin/.local/bin", "$HOME/.local/bin/:/bin", "linux", "/home/robin")).toBe(true);
    expect(onPath("/home/robin/.local/bin", "/usr/bin:/bin", "linux", "/home/robin")).toBe(false);
    expect(onPath("C:\\Pinboard\\bin", "C:\\Windows;c:\\pinboard\\bin", "win32", "D:\\robin")).toBe(true);
    expect(onPath("/x", undefined, "linux", "/home/robin")).toBe(false);
  });

  it("gives the one line that puts it on the PATH, for the person's shell", () => {
    expect(pathAdvice("/home/robin/.local/bin", "darwin", "/home/robin", "/bin/zsh")).toEqual({ how: "Add this line at the end of ~/.zprofile, then open a new terminal:", line: 'export PATH="$HOME/.local/bin:$PATH"' });
    expect(pathAdvice("/home/robin/.local/bin", "linux", "/home/robin", "/bin/bash").how).toContain("~/.bashrc");
    expect(pathAdvice("/home/robin/.local/bin", "darwin", "/home/robin", "/bin/bash").how).toContain("~/.bash_profile");
    expect(pathAdvice("/home/robin/.local/bin", "linux", "/home/robin", "/usr/bin/fish").line).toBe("fish_add_path ~/.local/bin");
    expect(pathAdvice("C:\\Pinboard\\bin", "win32", "D:\\robin", undefined).line).toContain('"Path", "User"');
  });
});

describe("the launcher installed and run for real, from the sources (this repository's Electron, build/cli.js)", () => {
  let base = "";
  let place: ReturnType<typeof launcherPlace>;
  let text = "";
  let web = "";
  let api = "";
  let store = "";

  const run = (cwd: string, args: string[], extraPath = ""): { status: number | null; stdout: string; stderr: string } => {
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${extraPath}${process.env.PATH ?? ""}` };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = extraPath ? spawnSync("pinboard", args, { cwd, env, encoding: "utf8", timeout: 20_000 }) : spawnSync(place.file, args, { cwd, env, encoding: "utf8", timeout: 20_000 });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };

  beforeAll(() => {
    if (!fs.existsSync(path.join(appFolder, "build", "cli.js"))) throw new Error("The app is not built: run `npm run build` (npm test does it).");
    base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-launcher-"));
    place = launcherPlace(process.platform === "win32" ? "win32" : "linux", path.join(base, "home"), path.join(base, "local"));
    web = path.join(base, "projects", "web");
    api = path.join(base, "projects", "api");
    fs.mkdirSync(api, { recursive: true });
    const dir = path.join(web, "docs", "codelead", "board");
    const ctx = boardContext({ dir, root: web });
    initBoard(ctx, { name: "acme", participants: [{ id: "robin", kind: "person", name: "Robin" }, { id: "claude", kind: "agent", name: "Claude Code" }] });
    createCard(ctx, "claude", { type: "question", title: "Which port?", description: "@robin 3000 or 5173?" });
    store = path.join(base, "user-data", "workspaces.json");
    fs.mkdirSync(path.dirname(store), { recursive: true });
    fs.writeFileSync(store, JSON.stringify({ schema: "pinboard.desktop.workspaces/1", workspaces: [{ dir, name: "acme", added: "t", projects: [{ name: "web", folder: web }, { name: "api", folder: api }] }] }));
    text = launcherText({ runtime: electronPath, cli: path.join(appFolder, "build", "cli.js"), workspaces: store }, process.platform);
  });
  afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

  it("is written, made where it goes, and runnable", () => {
    expect(launcherState(place, text)).toEqual({ kind: "missing" });
    expect(installLauncher(place, text, process.platform)).toBe("installed");
    expect(launcherState(place, text)).toEqual({ kind: "ours", current: true });
    if (process.platform !== "win32") expect(fs.statSync(place.file).mode & 0o111).not.toBe(0);
    expect(installLauncher(place, text, process.platform)).toBe("same");
  });

  it("runs pinboard --help with the app's runtime", () => {
    const help = run(base, ["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage: pinboard");
    expect(help.stdout).toContain("check [options]");
    expect(help.stdout).toContain("where [options]");
  });

  it("runs pinboard check --as robin on the board, in the project that holds it, and as a command found on the PATH", () => {
    const check = run(web, ["check", "--as", "robin"]);
    expect(check.status).toBe(0);
    expect(check.stdout).toContain("Which port?");
    if (process.platform !== "win32") expect(run(web, ["check", "--as", "robin"], `${place.dir}${path.delimiter}`).stdout).toContain("Which port?");
  });

  it("finds the workspace's board from another project of it, which has no board of its own", () => {
    expect(fs.realpathSync(run(api, ["where"]).stdout.trim())).toBe(fs.realpathSync(path.join(web, "docs", "codelead", "board")));
    const check = run(api, ["check", "--as", "robin"]);
    expect(check.status).toBe(0);
    expect(check.stdout).toContain("Which port?");
  });

  it("is the plain command in a folder of no workspace, and says there is no board there", () => {
    const where = run(base, ["where"]);
    expect(where.status).toBe(1);
    expect(where.stderr).toContain("belongs to no workspace");
  });

  it("is written again when it is the app's own, and never over a pinboard that is not", () => {
    const moved = launcherText({ runtime: electronPath, cli: path.join(appFolder, "build", "cli.js"), workspaces: path.join(base, "other.json") }, process.platform);
    expect(launcherState(place, moved)).toEqual({ kind: "ours", current: false });
    expect(installLauncher(place, moved, process.platform)).toBe("updated");
    fs.writeFileSync(place.file, "#!/bin/sh\necho someone else's pinboard\n");
    expect(launcherState(place, text)).toEqual({ kind: "foreign" });
    expect(() => installLauncher(place, text, process.platform)).toThrow(LauncherRefusal);
    expect(fs.readFileSync(place.file, "utf8")).toBe("#!/bin/sh\necho someone else's pinboard\n");
  });
});

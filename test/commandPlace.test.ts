import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  findOnPath,
  commandInfo,
  CommandRecord,
  commandSetting,
  commandState,
  folderVerdict,
  installCommand,
  isSystemFolder,
  linesAdded,
  otherProgram,
  otherProgramByPath,
  ownLaunchers,
  planCommand,
  profileTarget,
  removeCommand,
  removeLines,
  repairLaunchers,
  repairVerdict,
  type AppSelf,
  type CommandSetting
} from "../src/commandPlace.js";
import { isPackedTarget, launcherTargetOf, launcherText, LAUNCHER_MARKER } from "../src/launcher.js";

/**
 * Where the `pinboard` command goes, against folders made in a temporary folder: the home folder, the
 * PATH, the shell and the package managers' folders are all given (never this machine's own).
 */
const canWriteAnything = typeof process.getuid === "function" && process.getuid() === 0;

describe("the folder the command goes in, and the shell's settings file", () => {
  let base = "";
  let home = "";
  let brew = "";
  let local = "";
  let userBin = "";
  let record: CommandRecord;
  const self: AppSelf = { runtime: "/apps/Pinboard.app/Contents/MacOS/Pinboard", cli: "/apps/Pinboard.app/Contents/Resources/pinboard-cli/cli.js", packed: true };
  let text = "";

  /** The setting for a PATH of these folders, a shell, and the candidates ~/.local/bin, ~/bin and a stand-in for /opt/homebrew/bin. */
  const setting = (pathDirs: string[], shell: string | undefined = "/bin/zsh"): CommandSetting =>
    commandSetting({ platform: "darwin", home, pathValue: pathDirs.join(":"), shell, candidates: [local, userBin, brew] });

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-command-"));
    home = path.join(base, "home");
    fs.mkdirSync(home, { recursive: true });
    brew = path.join(base, "opt", "homebrew", "bin");
    local = path.join(home, ".local", "bin");
    userBin = path.join(home, "bin");
    record = new CommandRecord(path.join(base, "user-data"));
    text = launcherText({ runtime: self.runtime, cli: self.cli, workspaces: path.join(base, "user-data", "workspaces.json") }, "darwin");
  });
  afterEach(() => {
    // A folder made read-only by a test is made writable again so that it can be removed.
    for (const dir of [userBin, brew, local]) if (fs.existsSync(dir)) fs.chmodSync(dir, 0o755);
    fs.rmSync(base, { recursive: true, force: true });
  });

  describe("rule 1: a folder the terminal already searches", () => {
    it("takes ~/.local/bin first when it is on the PATH, exists and may be written: no settings file is touched", () => {
      fs.mkdirSync(local, { recursive: true });
      fs.mkdirSync(userBin, { recursive: true });
      const plan = planCommand(setting([userBin, local, "/usr/bin"]));
      expect(plan).toMatchObject({ place: { dir: local, file: path.join(local, "pinboard") }, how: "path" });
      installCommand(setting([userBin, local]), text, plan);
      expect(fs.readFileSync(path.join(local, "pinboard"), "utf8")).toContain(`# ${LAUNCHER_MARKER}`);
      expect(fs.readdirSync(home).sort()).toEqual([".local", "bin"]);
    });

    it("takes ~/bin when ~/.local/bin is not on the PATH, then the package managers' folder", () => {
      fs.mkdirSync(local, { recursive: true });
      fs.mkdirSync(userBin, { recursive: true });
      fs.mkdirSync(brew, { recursive: true });
      expect(planCommand(setting([userBin, brew])).place.dir).toBe(userBin);
      expect(planCommand(setting([brew])).place.dir).toBe(brew);
      expect(folderVerdict(local, setting([brew]))).toBe("not-on-path");
    });

    it("skips a folder that is on the PATH but missing; ~/.local/bin, which the app may make, is made when the PATH names it", () => {
      fs.mkdirSync(brew, { recursive: true });
      expect(folderVerdict(userBin, setting([userBin, brew]))).toBe("missing");
      expect(planCommand(setting([userBin, brew])).place.dir).toBe(brew);
      expect(planCommand(setting([local, brew])).place.dir).toBe(local);
      installCommand(setting([local, brew]), text);
      expect(fs.existsSync(path.join(local, "pinboard"))).toBe(true);
    });

    it.skipIf(canWriteAnything)("skips a folder on the PATH that the person may not write", () => {
      fs.mkdirSync(userBin, { recursive: true });
      fs.mkdirSync(brew, { recursive: true });
      fs.chmodSync(userBin, 0o555);
      expect(folderVerdict(userBin, setting([userBin, brew]))).toBe("not-writable");
      expect(planCommand(setting([userBin, brew])).place.dir).toBe(brew);
    });

    it("skips a folder that is writable but inside a version manager (~/bin linked into ~/.nvm/versions/…)", () => {
      const nvm = path.join(home, ".nvm", "versions", "node", "v22.12.0", "bin");
      fs.mkdirSync(nvm, { recursive: true });
      fs.symlinkSync(nvm, userBin);
      fs.mkdirSync(brew, { recursive: true });
      expect(folderVerdict(userBin, setting([userBin, brew]))).toBe("other-program");
      expect(planCommand(setting([userBin, brew])).place.dir).toBe(brew);
      // And a virtual environment by its marker, wherever it is.
      const venv = path.join(base, "work", "env");
      fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
      fs.writeFileSync(path.join(venv, "pyvenv.cfg"), "home = /somewhere\n");
      expect(otherProgram(path.join(venv, "bin"), home, "darwin")).toBe("a Python environment's folder");
    });

    it("knows other programs' folders by their path, and the folders a user command belongs in are none of them", () => {
      for (const dir of [
        path.join(home, ".nvm", "versions", "node", "v22.12.0", "bin"),
        path.join(home, ".pyenv", "shims"),
        path.join(home, ".cargo", "bin"),
        path.join(home, ".volta", "bin"),
        path.join(home, ".lmstudio", "bin"),
        path.join(home, "miniconda3", "bin"),
        path.join(home, "work", ".venv", "bin"),
        path.join(home, "go", "bin"),
        path.join(home, "app", "node_modules", ".bin"),
        "/opt/homebrew/opt/python@3.12/libexec/bin",
        "/opt/homebrew/Cellar/node/22.12.0/bin",
        "/Applications/Some Tool.app/Contents/Resources/bin",
        "/Library/Frameworks/Python.framework/Versions/3.12/bin"
      ]) {
        expect(otherProgramByPath(dir, home, "darwin"), dir).toBeDefined();
      }
      for (const dir of [local, userBin, "/opt/homebrew/bin", "/usr/local/bin"]) expect(otherProgramByPath(dir, home, "darwin"), dir).toBeUndefined();
    });

    it("never takes a system folder, by its path alone (nothing of it is read)", () => {
      for (const dir of ["/usr/bin", "/bin", "/sbin", "/usr/sbin", "/usr/libexec/x", "/System/Cryptexes/App/usr/bin"]) expect(isSystemFolder(dir, "darwin"), dir).toBe(true);
      for (const dir of ["/usr/local/bin", "/opt/homebrew/bin", local]) expect(isSystemFolder(dir, "darwin"), dir).toBe(false);
      const withSystem = commandSetting({ platform: "darwin", home, pathValue: "/usr/bin:/bin", shell: "/bin/zsh", candidates: ["/usr/bin", "/bin", local] });
      expect(folderVerdict("/usr/bin", withSystem)).toBe("system");
      expect(planCommand(withSystem).how).toBe("line");
    });

    it("never takes a folder with a pinboard that is not the app's, and says when such a pinboard comes earlier on the PATH (it would run instead)", () => {
      fs.mkdirSync(local, { recursive: true });
      fs.mkdirSync(userBin, { recursive: true });
      fs.writeFileSync(path.join(local, "pinboard"), "#!/bin/sh\necho another pinboard\n", { mode: 0o755 });
      const plan = planCommand(setting([local, userBin]));
      expect(folderVerdict(local, setting([local, userBin]))).toBe("another-pinboard");
      expect(plan.place.dir).toBe(userBin);
      expect(plan.shadow).toBe(path.join(local, "pinboard"));
      installCommand(setting([local, userBin]), text, plan);
      expect(fs.readFileSync(path.join(local, "pinboard"), "utf8")).toBe("#!/bin/sh\necho another pinboard\n");
      // A file that cannot run is no command; the app's own launcher earlier on the PATH is not another program's.
      const tools = path.join(home, "tools");
      fs.mkdirSync(tools);
      fs.writeFileSync(path.join(tools, "pinboard"), "notes\n", { mode: 0o644 });
      expect(planCommand(setting([tools, userBin])).shadow).toBeUndefined();
      fs.writeFileSync(path.join(tools, "pinboard"), text, { mode: 0o755 });
      expect(planCommand(setting([tools, userBin])).shadow).toBeUndefined();
    });

    it("keeps the app's launcher where it is while that folder still does, and keeps one launcher", () => {
      fs.mkdirSync(local, { recursive: true });
      fs.mkdirSync(userBin, { recursive: true });
      fs.writeFileSync(path.join(userBin, "pinboard"), text, { mode: 0o755 });
      expect(planCommand(setting([local, userBin])).place.dir).toBe(userBin);
      expect(commandState(setting([local, userBin]), text)).toMatchObject({ installed: { current: true, found: true } });
      expect(commandState(setting([local, userBin]), text).action).toBeUndefined();
      // ~/bin leaves the PATH: the command moves to ~/.local/bin, and the app's launcher in ~/bin goes.
      const done = installCommand(setting([local]), text);
      expect(fs.existsSync(path.join(userBin, "pinboard"))).toBe(false);
      expect(fs.existsSync(path.join(local, "pinboard"))).toBe(true);
      expect(done.said).toEqual(["The pinboard command, in ~/.local/bin/pinboard.", "~/bin/pinboard: removed; the command is in ~/.local/bin now."]);
    });
  });

  describe("rule 2: the line in the shell's settings file", () => {
    const zprofile = (): string => path.join(home, ".zprofile");
    const LINE = 'export PATH="$HOME/.local/bin:$PATH"';

    it("zsh: ~/.zprofile is made with the block, said first; it is removed again, and the file the app made goes with it", () => {
      const plan = planCommand(setting(["/usr/bin", "/bin"]));
      expect(plan.how).toBe("line");
      expect(plan.place.dir).toBe(local);
      expect(plan.profile).toMatchObject({ shell: "zsh", file: zprofile(), line: LINE, change: "create" });
      expect(plan.profile!.block.split("\n")).toEqual(["# pinboard:start", expect.stringContaining("Added by Pinboard Desktop"), LINE, "# pinboard:end"]);
      expect(fs.existsSync(zprofile())).toBe(false);
      const done = installCommand(setting(["/usr/bin"]), text, plan);
      expect(done.lineAdded).toBe(zprofile());
      expect(done.created).toBe(fs.realpathSync(zprofile()));
      record.noteCreated(done.created!);
      expect(fs.readFileSync(zprofile(), "utf8")).toBe(`${plan.profile!.block}\n`);
      expect(fs.existsSync(path.join(local, "pinboard"))).toBe(true);
      // Written once: the plan now says the line is there.
      expect(planCommand(setting(["/usr/bin"])).profile?.change).toBe("same");
      expect(installCommand(setting(["/usr/bin"]), text).said).toEqual([]);
      expect(commandState(setting(["/usr/bin"]), text)).toMatchObject({ installed: { found: true }, lines: [{ file: zprofile() }] });
      expect(commandState(setting(["/usr/bin"]), text).action).toBeUndefined();
      expect(removeLines(setting(["/usr/bin"]), record).said).toEqual(["~/.zprofile: deleted (Pinboard had made it for its line, and nothing else was in it)."]);
      expect(fs.existsSync(zprofile())).toBe(false);
      expect(fs.existsSync(path.join(local, "pinboard"))).toBe(true);
    });

    it("zsh: appended after the person's own text, which is never touched, and removed leaving the file exactly as it was; its permissions stay", () => {
      const original = "# my settings\neval \"$(/opt/homebrew/bin/brew shellenv)\"\n";
      fs.writeFileSync(zprofile(), original, { mode: 0o600 });
      fs.chmodSync(zprofile(), 0o600);
      const plan = planCommand(setting(["/usr/bin"]));
      expect(plan.profile?.change).toBe("append");
      installCommand(setting(["/usr/bin"]), text, plan);
      expect(fs.readFileSync(zprofile(), "utf8")).toBe(`${original}\n${plan.profile!.block}\n`);
      expect(fs.statSync(zprofile()).mode & 0o777).toBe(0o600);
      expect(removeLines(setting(["/usr/bin"]), record).said).toEqual(["~/.zprofile: Pinboard's line removed; the rest of the file is as it was."]);
      expect(fs.readFileSync(zprofile(), "utf8")).toBe(original);
      expect(fs.statSync(zprofile()).mode & 0o777).toBe(0o600);
    });

    it("replaces its own block in place, between the person's lines", () => {
      const old = ["# pinboard:start", "# an older comment", 'export PATH="$HOME/.local/bin:$PATH"', "# pinboard:end"].join("\n");
      fs.writeFileSync(zprofile(), `# before\n\n${old}\n\n# after\n`);
      const plan = planCommand(setting(["/usr/bin"]));
      expect(plan).toMatchObject({ how: "line", profile: { change: "replace" } });
      installCommand(setting(["/usr/bin"]), text, plan);
      expect(fs.readFileSync(zprofile(), "utf8")).toBe(`# before\n\n${plan.profile!.block}\n\n# after\n`);
    });

    it("keeps a file's CRLF line endings, writes through a symbolic link (which stays one), and refuses markers that do not pair", () => {
      fs.writeFileSync(zprofile(), "# mine\r\nexport EDITOR=vim\r\n");
      const plan = planCommand(setting(["/usr/bin"]));
      installCommand(setting(["/usr/bin"]), text, plan);
      expect(fs.readFileSync(zprofile(), "utf8")).toBe(`# mine\r\nexport EDITOR=vim\r\n\r\n${plan.profile!.block.replace(/\n/g, "\r\n")}\r\n`);
      removeLines(setting(["/usr/bin"]), record);
      expect(fs.readFileSync(zprofile(), "utf8")).toBe("# mine\r\nexport EDITOR=vim\r\n");

      fs.rmSync(zprofile());
      const dotfiles = path.join(home, "dotfiles");
      fs.mkdirSync(dotfiles);
      fs.writeFileSync(path.join(dotfiles, "zprofile"), "# kept in a repository\n");
      fs.symlinkSync(path.join(dotfiles, "zprofile"), zprofile());
      installCommand(setting(["/usr/bin"]), text);
      expect(fs.lstatSync(zprofile()).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(path.join(dotfiles, "zprofile"), "utf8")).toContain("# pinboard:start");
      removeLines(setting(["/usr/bin"]), record);
      expect(fs.lstatSync(zprofile()).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(path.join(dotfiles, "zprofile"), "utf8")).toBe("# kept in a repository\n");

      fs.rmSync(zprofile());
      fs.writeFileSync(zprofile(), "# pinboard:start\nhalf a block\n");
      const refused = planCommand(setting(["/usr/bin"]));
      expect(refused.how).toBe("advice");
      expect(refused.adviceReason).toMatch(/\.zprofile was left as it is: its # pinboard:start and # pinboard:end lines do not pair/);
      expect(refused.advice).toEqual({ how: "Add this line at the end of ~/.zprofile, then open a new terminal:", line: LINE });
      installCommand(setting(["/usr/bin"]), text, refused);
      expect(fs.readFileSync(zprofile(), "utf8")).toBe("# pinboard:start\nhalf a block\n");
      expect(() => removeLines(setting(["/usr/bin"]), record)).not.toThrow();
    });

    it.skipIf(canWriteAnything)("gives the line to copy, with the reason, when the settings file is read-only for the person", () => {
      fs.writeFileSync(zprofile(), "# managed elsewhere\n", { mode: 0o444 });
      fs.chmodSync(zprofile(), 0o444);
      const plan = planCommand(setting(["/usr/bin"]));
      expect(plan.how).toBe("advice");
      expect(plan.adviceReason).toBe("~/.zprofile is read-only for you, so Pinboard leaves it as it is.");
      fs.chmodSync(zprofile(), 0o644);
    });

    it("bash: ~/.bash_profile when it exists, else ~/.bash_login when it exists, else ~/.profile (bash reads only the first of them)", () => {
      const bash = setting(["/usr/bin"], "/bin/bash");
      expect(profileTarget(bash)?.file).toBe(path.join(home, ".profile"));
      fs.writeFileSync(path.join(home, ".profile"), "# sh and bash\n");
      fs.writeFileSync(path.join(home, ".bash_login"), "# login\n");
      expect(profileTarget(bash)?.file).toBe(path.join(home, ".bash_login"));
      fs.writeFileSync(path.join(home, ".bash_profile"), "# bash\n");
      expect(profileTarget(bash)?.file).toBe(path.join(home, ".bash_profile"));
      installCommand(bash, text);
      expect(fs.readFileSync(path.join(home, ".bash_profile"), "utf8")).toContain('export PATH="$HOME/.local/bin:$PATH"');
      expect(fs.readFileSync(path.join(home, ".profile"), "utf8")).toBe("# sh and bash\n");
      expect(fs.readFileSync(path.join(home, ".bash_login"), "utf8")).toBe("# login\n");
      expect(linesAdded(bash).map((entry) => entry.file)).toEqual([path.join(home, ".bash_profile")]);
      removeLines(bash, record);
      expect(fs.readFileSync(path.join(home, ".bash_profile"), "utf8")).toBe("# bash\n");
    });

    it("fish: a file of its own in ~/.config/fish/conf.d, made and removed whole", () => {
      const fish = setting(["/usr/bin"], "/opt/homebrew/bin/fish");
      const plan = planCommand(fish);
      const file = path.join(home, ".config", "fish", "conf.d", "pinboard.fish");
      expect(plan.profile).toMatchObject({ shell: "fish", file, line: 'fish_add_path --path "$HOME/.local/bin"', change: "create" });
      installCommand(fish, text, plan);
      expect(fs.readFileSync(file, "utf8")).toBe(`${plan.profile!.block}\n`);
      removeLines(fish, record);
      expect(fs.existsSync(file)).toBe(false);
      expect(fs.existsSync(path.join(home, ".config", "fish", "conf.d"))).toBe(true);
    });

    it("an unknown shell: the line to copy, and no settings file is touched", () => {
      const tcsh = setting(["/usr/bin"], "/bin/tcsh");
      const plan = planCommand(tcsh);
      expect(plan).toMatchObject({ how: "advice", place: { dir: local }, advice: { line: 'export PATH="$HOME/.local/bin:$PATH"' } });
      installCommand(tcsh, text, plan);
      expect(fs.readdirSync(home)).toEqual([".local"]);
      expect(planCommand(commandSetting({ platform: "darwin", home, pathValue: "/usr/bin", shell: undefined, candidates: [local, userBin] })).how).toBe("advice");
    });
  });

  describe("removing the command", () => {
    it("removes the app's launchers and its line, and nothing else: not another program's pinboard, not the person's lines", () => {
      fs.mkdirSync(userBin, { recursive: true });
      fs.writeFileSync(path.join(home, ".zprofile"), "# mine\n");
      installCommand(setting(["/usr/bin"]), text);
      fs.writeFileSync(path.join(userBin, "pinboard"), "#!/bin/sh\necho another pinboard\n", { mode: 0o755 });
      const removed = removeCommand(setting(["/usr/bin"]), record);
      expect(removed.failed).toEqual([]);
      expect(removed.said).toEqual(["~/.local/bin/pinboard: removed.", "~/.zprofile: Pinboard's line removed; the rest of the file is as it was."]);
      expect(fs.existsSync(path.join(local, "pinboard"))).toBe(false);
      expect(fs.readFileSync(path.join(userBin, "pinboard"), "utf8")).toBe("#!/bin/sh\necho another pinboard\n");
      expect(fs.readFileSync(path.join(home, ".zprofile"), "utf8")).toBe("# mine\n");
      expect(ownLaunchers(setting(["/usr/bin"]))).toEqual([]);
    });

    it("from a folder the terminal searches: only the launcher goes (there is no line)", () => {
      fs.mkdirSync(userBin, { recursive: true });
      installCommand(setting([userBin]), text);
      expect(removeCommand(setting([userBin]), record).said).toEqual(["~/bin/pinboard: removed."]);
      expect(fs.readdirSync(home)).toEqual(["bin"]);
      expect(fs.readdirSync(userBin)).toEqual([]);
    });
  });

  describe("what the command's screen shows", () => {
    it("the place, whether terminals find it and how, the line, and what Install would do", () => {
      fs.mkdirSync(userBin, { recursive: true });
      expect(commandInfo(setting([userBin]), text, self, record)).toMatchObject({ plan: { dirShown: "~/bin", how: "path" }, lines: [], action: "install" });
      installCommand(setting([userBin]), text);
      const info = commandInfo(setting([userBin]), text, self, record);
      expect(info).toMatchObject({ installed: { fileShown: "~/bin/pinboard", current: true, found: true, via: "path" }, lines: [] });
      expect(info.action).toBeUndefined();
      // ~/bin leaves the PATH: terminals do not find it, and Repair says where it would go.
      expect(commandInfo(setting(["/usr/bin"]), text, self, record)).toMatchObject({ installed: { found: false }, plan: { how: "line", line: { fileShown: "~/.zprofile", change: "create" } }, action: "repair" });
      removeCommand(setting([userBin]), record);
      installCommand(setting(["/usr/bin"]), text);
      expect(commandInfo(setting(["/usr/bin"]), text, self, record)).toMatchObject({ installed: { fileShown: "~/.local/bin/pinboard", found: true, via: "line" }, lines: [{ fileShown: "~/.zprofile" }] });
      // The date is the computer's own, not UTC's: late on 2 December UTC is already the 3rd east of UTC.
      record.noteRepaired({ at: "2026-12-02T23:30:00.000Z", why: "moved", file: path.join(local, "pinboard") });
      const at = new Date("2026-12-02T23:30:00.000Z");
      const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
      expect(commandInfo(setting(["/usr/bin"]), text, self, record).repaired).toEqual({ on: day, why: "moved" });
    });

    it("says 'unknown' when the PATH could not be read, rather than guessing", () => {
      fs.mkdirSync(userBin, { recursive: true });
      fs.writeFileSync(path.join(userBin, "pinboard"), text, { mode: 0o755 });
      const unread = commandSetting({ platform: "darwin", home, pathValue: "/usr/bin:/bin", pathKnown: false, shell: "/bin/zsh", candidates: [local, userBin] });
      expect(commandState(unread, text).installed?.found).toBe("unknown");
    });
  });
});

describe("the launcher repairs itself when the app moved", () => {
  const packed: AppSelf = { runtime: "/Applications/Pinboard.app/Contents/MacOS/Pinboard", cli: "/Applications/Pinboard.app/Contents/Resources/pinboard-cli/cli.js", packed: true };
  const sources: AppSelf = { runtime: "/work/pinboard-desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron", cli: "/work/pinboard-desktop/build/cli.js", packed: false };
  const write = (runs: AppSelf, workspaces = "/data/workspaces.json"): string => launcherText({ runtime: runs.runtime, cli: runs.cli, workspaces }, "darwin");
  const existing = (...apps: AppSelf[]): ((file: string) => boolean) => (file) => apps.some((entry) => entry.runtime === file || entry.cli === file);
  const moved: AppSelf = { runtime: "/Volumes/Gone/Pinboard.app/Contents/MacOS/Pinboard", cli: "/Volumes/Gone/Pinboard.app/Contents/Resources/pinboard-cli/cli.js", packed: true };
  const otherPacked: AppSelf = { runtime: "/Volumes/Apps/Pinboard.app/Contents/MacOS/Pinboard", cli: "/Volumes/Apps/Pinboard.app/Contents/Resources/pinboard-cli/cli.js", packed: true };
  const otherSources: AppSelf = { runtime: "/work/other-checkout/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron", cli: "/work/other-checkout/build/cli.js", packed: false };

  it("reads back what a launcher runs, in sh and in cmd, quotes and percent signs included", () => {
    const target = { runtime: "/apps/It's Pinboard.app/Contents/MacOS/Pinboard", cli: "/apps/It's Pinboard.app/Contents/Resources/pinboard-cli/cli.js", workspaces: "/data/it's here/workspaces.json" };
    expect(launcherTargetOf(launcherText(target, "darwin"), "darwin")).toEqual(target);
    const windows = { runtime: "C:\\Apps\\Pinboard\\Pinboard.exe", cli: "C:\\Apps\\Pinboard\\resources\\pinboard-cli\\cli.js", workspaces: "C:\\Data\\100%\\workspaces.json" };
    expect(launcherTargetOf(launcherText(windows, "win32"), "win32")).toEqual(windows);
    expect(launcherTargetOf("#!/bin/sh\nexec node pinboard.js\n", "darwin")).toBeUndefined();
    expect(isPackedTarget(windows)).toBe(true);
    expect(isPackedTarget({ ...target, cli: "/work/build/cli.js" })).toBe(false);
  });

  it("the same app: nothing; the same app with other words: written again, quietly", () => {
    expect(repairVerdict(write(packed), write(packed), packed, "darwin", existing(packed))).toEqual({ kind: "same" });
    expect(repairVerdict(write(packed, "/old/workspaces.json"), write(packed), packed, "darwin", existing(packed))).toEqual({ kind: "rewrite" });
    expect(repairVerdict(write(sources, "/old/workspaces.json"), write(sources), sources, "darwin", existing(sources))).toEqual({ kind: "rewrite" });
  });

  it("the app it runs is gone (moved or removed): written again for this app and recorded, packed or from the sources", () => {
    expect(repairVerdict(write(moved), write(packed), packed, "darwin", existing(packed))).toEqual({ kind: "rewrite", why: "moved" });
    expect(repairVerdict(write(moved), write(sources), sources, "darwin", existing(sources))).toEqual({ kind: "rewrite", why: "moved" });
  });

  it("another copy that still exists: a packed app takes it over; the sources leave it to that copy (a packed app, or another checkout)", () => {
    expect(repairVerdict(write(otherPacked), write(packed), packed, "darwin", existing(packed, otherPacked))).toEqual({ kind: "rewrite", why: "another-copy" });
    expect(repairVerdict(write(sources), write(packed), packed, "darwin", existing(packed, sources))).toEqual({ kind: "rewrite", why: "another-copy" });
    expect(repairVerdict(write(packed), write(sources), sources, "darwin", existing(packed, sources))).toEqual({ kind: "leave", runs: { runtime: packed.runtime, cli: packed.cli, workspaces: "/data/workspaces.json" } });
    expect(repairVerdict(write(otherSources), write(sources), sources, "darwin", existing(otherSources, sources)).kind).toBe("leave");
    // A launcher of the app's in a form this copy cannot read: a packed app writes it again, the sources leave it.
    const odd = `#!/bin/sh\n# ${LAUNCHER_MARKER}\nexec something else\n`;
    expect(repairVerdict(odd, write(packed), packed, "darwin").kind).toBe("rewrite");
    expect(repairVerdict(odd, write(sources), sources, "darwin").kind).toBe("leave");
  });

  describe("at start, in the folders of the command", () => {
    let base = "";
    let home = "";
    let setting: CommandSetting;
    beforeEach(() => {
      base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-repair-"));
      home = path.join(base, "home");
      fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
      fs.mkdirSync(path.join(home, "bin"), { recursive: true });
      setting = commandSetting({ platform: "darwin", home, pathValue: undefined, shell: "/bin/zsh", candidates: [path.join(home, ".local", "bin"), path.join(home, "bin")] });
    });
    afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

    it("finds the app's launcher by its marker line in any of them, writes again the one whose app is gone, and leaves another program's pinboard", () => {
      fs.writeFileSync(path.join(home, "bin", "pinboard"), write(moved), { mode: 0o755 });
      fs.writeFileSync(path.join(home, ".local", "bin", "pinboard"), "#!/bin/sh\necho another pinboard\n", { mode: 0o755 });
      expect(repairLaunchers(setting, write(packed), packed, existing(packed))).toEqual([{ file: path.join(home, "bin", "pinboard"), why: "moved" }]);
      expect(fs.readFileSync(path.join(home, "bin", "pinboard"), "utf8")).toBe(write(packed));
      expect(fs.readFileSync(path.join(home, ".local", "bin", "pinboard"), "utf8")).toBe("#!/bin/sh\necho another pinboard\n");
      expect(repairLaunchers(setting, write(packed), packed, existing(packed))).toEqual([]);
    });

    it("from the sources, does not take the command of an installed app that still exists", () => {
      fs.writeFileSync(path.join(home, "bin", "pinboard"), write(packed), { mode: 0o755 });
      expect(repairLaunchers(setting, write(sources), sources, existing(packed, sources))).toEqual([]);
      expect(fs.readFileSync(path.join(home, "bin", "pinboard"), "utf8")).toBe(write(packed));
      // The screen says which copy it runs, and the New workspace checkbox starts unticked for it.
      const info = commandInfo({ ...setting, pathValue: path.join(home, "bin") }, write(sources), sources, new CommandRecord(path.join(base, "user-data")), existing(packed, sources));
      expect(info.installed).toMatchObject({ current: false });
      expect(info.otherCopy).toBe(packed.runtime);
      expect(info.action).toBe("repair");
    });
  });
});

describe("whether a command is on the PATH a terminal gets (the codelead command, for the agents the app offers)", () => {
  let base = "";
  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-onpath-"));
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("finds the first file of that name that may be run, in the PATH's own order, and nothing else", () => {
    const home = path.join(base, "home");
    const first = path.join(base, "first");
    const second = path.join(home, ".local", "bin");
    for (const dir of [first, second]) fs.mkdirSync(dir, { recursive: true });
    const setting = (pathValue: string | undefined) => commandSetting({ platform: "darwin", home, pathValue, shell: "/bin/zsh" });
    expect(findOnPath("codelead", setting([first, "~/.local/bin"].join(":")))).toBeUndefined();
    // A file that may not be run, or a folder of that name, is no command.
    fs.writeFileSync(path.join(first, "codelead"), "not a program\n", { mode: 0o644 });
    fs.mkdirSync(path.join(second, "codelead"));
    expect(findOnPath("codelead", setting([first, "~/.local/bin"].join(":")))).toBeUndefined();
    fs.rmSync(path.join(second, "codelead"), { recursive: true });
    fs.writeFileSync(path.join(second, "codelead"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    // The PATH's ~ is the home folder, as a terminal reads it.
    expect(findOnPath("codelead", setting([first, "~/.local/bin"].join(":")))).toBe(path.join(second, "codelead"));
    fs.chmodSync(path.join(first, "codelead"), 0o755);
    expect(findOnPath("codelead", setting([first, "~/.local/bin"].join(":")))).toBe(path.join(first, "codelead"));
    expect(findOnPath("codelead", setting(undefined))).toBeUndefined();
  });

  it("on Windows, finds the name with the extensions a terminal runs", () => {
    const dir = path.join(base, "bin");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "codelead.cmd"), "@echo off\r\n");
    const setting = commandSetting({ platform: "win32", home: base, pathValue: dir, shell: undefined, localAppData: base });
    expect(findOnPath("codelead", setting)).toBe(path.join(dir, "codelead.cmd"));
  });
});

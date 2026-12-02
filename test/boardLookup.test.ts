import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { namesBoard, withBoard, workspaceForFolder } from "../src/boardLookup.js";
import type { Workspace } from "../src/workspaces.js";

describe("the board of the folder the pinboard command runs in", () => {
  let base = "";
  let workspaces: Workspace[] = [];
  const web = (): string => path.join(base, "web");
  const api = (): string => path.join(base, "api");
  const nested = (): string => path.join(base, "api", "tools");

  beforeAll(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-lookup-"));
    for (const folder of [web(), path.join(api(), "src", "deep"), nested(), path.join(base, "elsewhere")]) fs.mkdirSync(folder, { recursive: true });
    workspaces = [
      { dir: path.join(web(), "docs", "codelead", "board"), name: "acme", added: "t", projects: [{ name: "web", folder: web() }, { name: "api", folder: api() }] },
      { dir: path.join(nested(), "docs", "codelead", "board"), name: "tooling", added: "t", projects: [{ name: "tools", folder: nested() }] }
    ];
  });
  afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

  it("finds the workspace from inside one of its projects", () => {
    expect(workspaceForFolder(api(), workspaces)?.workspace.name).toBe("acme");
    expect(workspaceForFolder(api(), workspaces)?.project.name).toBe("api");
  });

  it("finds it from a subfolder of a project", () => {
    expect(workspaceForFolder(path.join(api(), "src", "deep"), workspaces)?.project.name).toBe("api");
  });

  it("finds it from the project that holds the board", () => {
    expect(workspaceForFolder(web(), workspaces)?.workspace.dir).toBe(path.join(web(), "docs", "codelead", "board"));
  });

  it("takes the deepest project when one project's folder is inside another's", () => {
    expect(workspaceForFolder(nested(), workspaces)?.workspace.name).toBe("tooling");
  });

  it("finds nothing outside every workspace", () => {
    expect(workspaceForFolder(path.join(base, "elsewhere"), workspaces)).toBeUndefined();
    expect(workspaceForFolder(base, workspaces)).toBeUndefined();
    expect(workspaceForFolder(`${web()}-other`, workspaces)).toBeUndefined();
  });

  it("reads folders through their links (a temporary folder's real path)", () => {
    const real = fs.realpathSync(api());
    expect(workspaceForFolder(real, workspaces)?.project.name).toBe("api");
  });
});

describe("the arguments the pinboard command runs with", () => {
  it("adds --board to a command on a board", () => {
    expect(withBoard(["check", "--as", "claude"], "/b")).toEqual(["check", "--as", "claude", "--board", "/b"]);
    expect(withBoard(["move", "3", "4", "--to", "done", "--as", "robin"], "/b")).toEqual(["move", "3", "4", "--to", "done", "--as", "robin", "--board", "/b"]);
  });

  it("lets a --board the caller gave win, in either spelling", () => {
    expect(withBoard(["check", "--board", "/mine", "--as", "claude"], "/b")).toEqual(["check", "--board", "/mine", "--as", "claude"]);
    expect(withBoard(["list", "--board=/mine"], "/b")).toEqual(["list", "--board=/mine"]);
    expect(namesBoard(["new", "--", "--board"])).toBe(false);
  });

  it("leaves alone what is not a command on a board: no command, help, init, the launcher's own where", () => {
    for (const args of [[], ["--help"], ["--version"], ["help", "check"], ["init", "--person", "robin"], ["where"]]) expect(withBoard(args, "/b")).toEqual(args);
  });

  it("names the schedules' list when schedules comes alone, and puts --board before a --", () => {
    expect(withBoard(["schedules"], "/b")).toEqual(["schedules", "list", "--board", "/b"]);
    expect(withBoard(["schedules", "--json"], "/b")).toEqual(["schedules", "list", "--json", "--board", "/b"]);
    expect(withBoard(["schedules", "run"], "/b")).toEqual(["schedules", "run", "--board", "/b"]);
    expect(withBoard(["reply", "3", "--as", "claude", "--", "--text"], "/b")).toEqual(["reply", "3", "--as", "claude", "--board", "/b", "--", "--text"]);
  });
});

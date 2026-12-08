import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boardFolderIn, defaultProjectName, parseWorkspaces, projectNameProblem, rootOfBoard, shownPath, StoreRefusal, WorkspaceStore, workspacesFromRecent, WORKSPACES_FILE } from "../src/workspaces.js";

const board = (root: string): string => path.join(root, "docs", "codelead", "board");

describe("the workspaces store", () => {
  let base = "";
  let userData = "";
  let store: WorkspaceStore;
  const web = (): string => path.join(base, "projects", "web");
  const api = (): string => path.join(base, "projects", "api");

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-store-"));
    userData = path.join(base, "user-data");
    store = new WorkspaceStore(userData, "linux");
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("starts empty, and writes its file in the app's user-data folder only", () => {
    expect(store.list()).toEqual([]);
    expect(fs.readdirSync(userData)).toEqual([WORKSPACES_FILE]);
  });

  it("adds a workspace on top with its first project, the folder that holds the board; adding it again keeps its place", () => {
    store.add({ dir: board(web()), name: "acme", project: { name: "web", folder: web() } }, new Date("2026-12-01T10:00:00Z"));
    store.add({ dir: board(api()), name: "tools", project: { name: "api", folder: api() } }, new Date("2026-12-01T11:00:00Z"));
    expect(store.list().map((entry) => entry.name)).toEqual(["tools", "acme"]);
    store.add({ dir: board(web()), name: "acme renamed", project: { name: "web", folder: web() } });
    expect(store.list().map((entry) => entry.name)).toEqual(["tools", "acme renamed"]);
    expect(store.find(board(web()))?.projects).toEqual([{ name: "web", folder: web() }]);
    expect(store.list()[1]?.added).toBe("2026-12-01T10:00:00Z");
  });

  it("adds and removes projects; the first, which holds the board, stays, and says why", () => {
    store.add({ dir: board(web()), name: "acme", project: { name: "web", folder: web() } });
    store.addProject(board(web()), { name: "api", folder: api() });
    expect(store.find(board(web()))?.projects.map((project) => project.name)).toEqual(["web", "api"]);
    expect(store.projectAt(path.join(api()))?.workspace.name).toBe("acme");
    expect(() => store.removeProject(board(web()), web())).toThrow(StoreRefusal);
    expect(() => store.removeProject(board(web()), web())).toThrow("web holds the workspace's board, so it stays while the workspace is in the list.");
    store.removeProject(board(web()), api());
    expect(store.find(board(web()))?.projects.map((project) => project.name)).toEqual(["web"]);
  });

  it("refuses a project whose name is taken, whose name is not a project's, or whose folder is a project already", () => {
    store.add({ dir: board(web()), name: "acme", project: { name: "web", folder: web() } });
    store.add({ dir: board(api()), name: "tools", project: { name: "api", folder: api() } });
    const other = path.join(base, "projects", "other");
    expect(store.projectProblem(board(web()), { name: "web", folder: other })).toBe("The workspace has a project called web already: give this one another name.");
    expect(store.projectProblem(board(web()), { name: "two words", folder: other })).toMatch(/cannot be a project's name/);
    expect(store.projectProblem(board(web()), { name: "api2", folder: api() })).toBe("That folder is already the project api of the workspace tools.");
    expect(store.projectProblem(board(web()), { name: "other", folder: other })).toBeUndefined();
    expect(() => store.add({ dir: path.join(base, "elsewhere"), name: "x", project: { name: "api", folder: api() } })).toThrow(/already the project api/);
  });

  it("keeps the files the app created in a project, and forgets them again", () => {
    store.add({ dir: board(web()), name: "acme", project: { name: "web", folder: web() } });
    store.noteCreated(board(web()), web(), "CLAUDE.md");
    store.noteCreated(board(web()), web(), "CLAUDE.md");
    store.noteCreated(board(web()), web(), "AGENTS.md");
    expect(store.find(board(web()))?.projects[0]?.createdFiles).toEqual(["CLAUDE.md", "AGENTS.md"]);
    store.dropCreated(board(web()), web(), "CLAUDE.md");
    store.dropCreated(board(web()), web(), "AGENTS.md");
    expect(store.find(board(web()))?.projects[0]).toEqual({ name: "web", folder: web() });
  });

  it("orders Open Recent by when a workspace was opened, and forgets a workspace", () => {
    store.add({ dir: board(web()), name: "acme", project: { name: "web", folder: web() } });
    store.add({ dir: board(api()), name: "tools", project: { name: "api", folder: api() } });
    store.opened(board(web()), "acme", new Date("2026-12-01T12:00:00Z"));
    store.opened(board(api()), "tools", new Date("2026-12-01T09:00:00Z"));
    expect(store.recent().map((entry) => entry.name)).toEqual(["acme", "tools"]);
    store.forget(board(web()));
    expect(store.list().map((entry) => entry.name)).toEqual(["tools"]);
  });

  it("makes its list once from the old recent boards, each a workspace of one project, and never reads that file again", () => {
    fs.mkdirSync(userData, { recursive: true });
    const recent = { schema: "pinboard.desktop.recent/1", boards: [{ dir: board(web()), name: "web-workspace", opened: "2026-11-30T10:00:00Z" }, { dir: path.join(base, "loose-board"), name: "loose", opened: "2026-11-29T10:00:00Z" }] };
    fs.writeFileSync(path.join(userData, "recent-boards.json"), JSON.stringify(recent));
    const list = store.list();
    expect(list).toEqual([
      { dir: board(web()), name: "web-workspace", added: "2026-11-30T10:00:00Z", opened: "2026-11-30T10:00:00Z", projects: [{ name: "web", folder: web() }] },
      { dir: path.join(base, "loose-board"), name: "loose", added: "2026-11-29T10:00:00Z", opened: "2026-11-29T10:00:00Z", projects: [{ name: "loose-board", folder: path.join(base, "loose-board") }] }
    ]);
    store.forget(board(web()));
    store.forget(path.join(base, "loose-board"));
    expect(new WorkspaceStore(userData, "linux").list()).toEqual([]);
    const file = JSON.parse(fs.readFileSync(path.join(userData, WORKSPACES_FILE), "utf8")) as { migratedFrom?: string };
    expect(file.migratedFrom).toBe("recent-boards.json");
    expect(JSON.parse(fs.readFileSync(path.join(userData, "recent-boards.json"), "utf8"))).toEqual(recent);
  });

  it("reads a broken file as an empty list, without making it again from the old boards", () => {
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(path.join(userData, "recent-boards.json"), JSON.stringify({ boards: [{ dir: board(web()), name: "web", opened: "2026-11-30T10:00:00Z" }] }));
    fs.writeFileSync(path.join(userData, WORKSPACES_FILE), "{ not json");
    expect(store.list()).toEqual([]);
  });
});

describe("reading the list and naming projects", () => {
  it("leaves out what is not a workspace, a second line for one board, and a project of a folder or a name seen already; the folder that holds the board comes back first", () => {
    const root = path.resolve("/work/web");
    const parsed = parseWorkspaces(
      {
        workspaces: [
          { dir: board(root), name: "acme", added: "t", projects: [{ name: "api", folder: path.resolve("/work/api") }, { name: "api", folder: path.resolve("/work/api2") }, { name: "x", folder: "relative" }] },
          { dir: board(root), name: "again", added: "t", projects: [] },
          { dir: "relative", name: "bad", added: "t", projects: [] },
          "nonsense"
        ]
      },
      "linux"
    );
    expect(parsed).toEqual([{ dir: board(root), name: "acme", added: "t", projects: [{ name: "web", folder: root }, { name: "api", folder: path.resolve("/work/api") }] }]);
  });

  it("finds the folder that holds a board, and names a project after its folder by the package's rule", () => {
    expect(rootOfBoard(board(path.resolve("/work/web")))).toBe(path.resolve("/work/web"));
    expect(rootOfBoard(path.join(path.resolve("/work/shop"), "docs", "pinboard"))).toBe(path.resolve("/work/shop"));
    expect(boardFolderIn(path.resolve("/work/shop"), path.join(path.resolve("/work/shop"), "docs", "pinboard"))).toBe("docs/pinboard");
    expect(boardFolderIn(path.resolve("/work/web"), board(path.resolve("/work/web")))).toBe("docs/codelead/board");
    expect(boardFolderIn(path.resolve("/work/api"), board(path.resolve("/work/web")))).toBeUndefined();
    expect(defaultProjectName("/work/My App!")).toBe("My-App");
    expect(defaultProjectName("/work/.hidden")).toBe("hidden");
    expect(projectNameProblem("web")).toBeUndefined();
    expect(projectNameProblem("-web")).toMatch(/cannot be a project's name/);
    expect(workspacesFromRecent({ boards: [] })).toEqual([]);
  });

  it("shows a folder under the home folder as ~/…", () => {
    expect(shownPath("/home/robin/projects/web", "/home/robin", "linux")).toBe("~/projects/web");
    expect(shownPath("/home/robin", "/home/robin", "linux")).toBe("~");
    expect(shownPath("/srv/web", "/home/robin", "linux")).toBe("/srv/web");
    expect(shownPath("/home/Robin/Projects/Web", "/HOME/robin", "darwin")).toBe("~/Projects/Web");
  });
});
